import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError, sleep } from 'n8n-workflow';

const BASE_URL = 'https://hansatic.com/api/v1';
const POLL_MS = 2000;
const WAIT_LIMIT_MS = 360_000;

async function hansaticRequest(
	context: IExecuteFunctions,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
): Promise<IDataObject> {
	const response = (await context.helpers.httpRequestWithAuthentication.call(
		context,
		'hansaticApi',
		{
			method,
			url: `${BASE_URL}${path}`,
			body,
			json: true,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		},
	)) as { statusCode: number; body: IDataObject };

	if (response.statusCode >= 300) {
		const error = response.body?.error as IDataObject | undefined;
		throw new NodeApiError(context.getNode(), (response.body ?? {}) as JsonObject, {
			message: (error?.message as string) ?? `Hansatic returned HTTP ${response.statusCode}`,
			description: error?.code as string | undefined,
			httpCode: String(response.statusCode),
		});
	}
	return response.body;
}

function parseItems(context: IExecuteFunctions, raw: unknown, itemIndex: number): IDataObject[] {
	let value = raw;
	if (typeof value === 'string') {
		try {
			value = JSON.parse(value);
		} catch {
			throw new NodeOperationError(context.getNode(), 'Cargo (JSON) is not valid JSON', {
				itemIndex,
			});
		}
	}
	if (!Array.isArray(value) || value.length === 0) {
		throw new NodeOperationError(context.getNode(), 'Cargo (JSON) must be a non-empty array', {
			itemIndex,
		});
	}
	return value as IDataObject[];
}

const CARGO_FIELDS = [
	'name',
	'length',
	'width',
	'height',
	'weight',
	'quantity',
	'stackable',
	'max_stack',
	'fragile',
	'tiltable',
	'destination_stop',
];
const NUMBER_FIELDS = [
	'length',
	'width',
	'height',
	'weight',
	'quantity',
	'max_stack',
	'destination_stop',
];

// Order lines often arrive from spreadsheets as text, so numeric columns are converted here.
function toCargoLine(json: IDataObject): IDataObject {
	const line: IDataObject = {};
	for (const field of CARGO_FIELDS) {
		let value = json[field];
		if (value === undefined || value === null || value === '') continue;
		if (NUMBER_FIELDS.includes(field) && typeof value === 'string') value = Number(value);
		line[field] = value;
	}
	return line;
}

export class Hansatic implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Hansatic',
		name: 'hansatic',
		icon: { light: 'file:hansatic.svg', dark: 'file:hansatic.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle: '={{$parameter["operation"]}}',
		description: 'Plan how cargo is loaded into a truck, van, container or pallet',
		defaults: {
			name: 'Hansatic',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'hansaticApi', required: true }],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Get Job', value: 'getJob', action: 'Get a packing job' },
					{ name: 'List Vehicles', value: 'listVehicles', action: 'List vehicles' },
					{ name: 'Pack Cargo', value: 'pack', action: 'Pack cargo into a vehicle' },
				],
				default: 'pack',
			},
			{
				displayName: 'Vehicle Name or ID',
				name: 'vehicle',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getVehicles' },
				default: 'CURTAINSIDER_136',
				required: true,
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
				displayOptions: { show: { operation: ['pack'] } },
			},
			{
				displayName: 'Cargo Source',
				name: 'cargoSource',
				type: 'options',
				options: [
					{
						name: 'Input Items',
						value: 'inputItems',
						description: 'Each input item is one cargo line, and all of them form one load',
					},
					{
						name: 'JSON',
						value: 'json',
						description: 'Cargo lines given as a JSON array',
					},
				],
				default: 'inputItems',
				description:
					'Input items need the fields length, width, height and weight (mm and kg by default); name and quantity are optional',
				displayOptions: { show: { operation: ['pack'] } },
			},
			{
				displayName: 'Cargo (JSON)',
				name: 'cargoJson',
				type: 'json',
				default:
					'[\n  { "name": "Pallet", "length": 1200, "width": 800, "height": 1500, "weight": 450, "quantity": 10 }\n]',
				required: true,
				displayOptions: { show: { operation: ['pack'], cargoSource: ['json'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				displayOptions: { show: { operation: ['pack'] } },
				options: [
					{
						displayName: 'Loading Meter Limit',
						name: 'ldm_limit_m',
						type: 'number',
						default: 13.6,
						description: 'Use only the first N loading meters (trucks)',
					},
					{
						displayName: 'Objective',
						name: 'objective',
						type: 'options',
						options: [
							{ name: 'Fewest Loading Meters', value: 'ldm' },
							{ name: 'Fewest Pallet Positions', value: 'pallets' },
						],
						default: 'ldm',
					},
					{
						displayName: 'Pallet Max Height (Mm)',
						name: 'pallet_max_height_mm',
						type: 'number',
						default: 2200,
						description: 'Pallet builds only. Send inches when units are imperial.',
					},
					{
						displayName: 'Plan Name',
						name: 'name',
						type: 'string',
						default: '',
					},
					{
						displayName: 'Sandbox',
						name: 'sandbox',
						type: 'boolean',
						default: true,
						description: 'Whether to test without saving a plan',
					},
					{
						displayName: 'Units',
						name: 'units',
						type: 'options',
						options: [
							{ name: 'Metric (Mm, Kg)', value: 'metric' },
							{ name: 'Imperial (In, Lb)', value: 'imperial' },
						],
						default: 'metric',
					},
				],
			},
			{
				displayName: 'Job ID',
				name: 'jobId',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { operation: ['getJob'] } },
			},
		],
	};

	methods = {
		loadOptions: {
			async getVehicles(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const response = (await this.helpers.httpRequestWithAuthentication.call(
					this,
					'hansaticApi',
					{ method: 'GET', url: `${BASE_URL}/vehicles`, json: true },
				)) as { vehicles: Array<{ code: string; category: string }> };

				return response.vehicles.map((vehicle) => ({
					name: `${vehicle.code} (${vehicle.category.replace('_', ' ')})`,
					value: vehicle.code,
				}));
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const output: INodeExecutionData[] = [];

		const operation = this.getNodeParameter('operation', 0) as string;
		const wholeInputIsOneLoad =
			operation === 'pack' && this.getNodeParameter('cargoSource', 0) === 'inputItems';
		const runs = wholeInputIsOneLoad ? Math.min(items.length, 1) : items.length;

		for (let itemIndex = 0; itemIndex < runs; itemIndex++) {
			const pairedItem = wholeInputIsOneLoad
				? items.map((_, item) => ({ item }))
				: { item: itemIndex };
			try {
				if (operation === 'listVehicles') {
					const response = await hansaticRequest(this, 'GET', '/vehicles');
					for (const vehicle of response.vehicles as IDataObject[]) {
						output.push({ json: vehicle, pairedItem });
					}
					continue;
				}

				if (operation === 'getJob') {
					const jobId = this.getNodeParameter('jobId', itemIndex) as string;
					const job = await hansaticRequest(this, 'GET', `/jobs/${encodeURIComponent(jobId)}`);
					output.push({ json: job, pairedItem });
					continue;
				}

				const cargo = wholeInputIsOneLoad
					? items.map((item) => toCargoLine(item.json))
					: parseItems(this, this.getNodeParameter('cargoJson', itemIndex), itemIndex);
				const options = this.getNodeParameter('options', itemIndex, {}) as IDataObject;
				if (options.name === '') delete options.name;

				const submitted = await hansaticRequest(this, 'POST', '/pack', {
					...options,
					vehicle: this.getNodeParameter('vehicle', itemIndex) as string,
					items: cargo,
				});

				const jobId = submitted.job_id as string;
				const deadline = Date.now() + WAIT_LIMIT_MS;
				let job: IDataObject = {};
				do {
					await sleep(POLL_MS);
					job = await hansaticRequest(this, 'GET', `/jobs/${jobId}`);
				} while (job.status !== 'done' && job.status !== 'failed' && Date.now() < deadline);

				if (job.status !== 'done') {
					const reason =
						job.status === 'failed'
							? `Packing failed: ${JSON.stringify(job.error)}`
							: `Job ${jobId} is still running. Fetch it later with Get Job.`;
					throw new NodeOperationError(this.getNode(), reason, { itemIndex });
				}

				output.push({
					json: { job_id: jobId, ...(job.result as IDataObject) },
					pairedItem,
				});
			} catch (error) {
				if (this.continueOnFail()) {
					output.push({ json: { error: (error as Error).message }, pairedItem });
					continue;
				}
				if (error instanceof NodeApiError) {
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject, { itemIndex });
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex });
			}
		}

		return [output];
	}
}
