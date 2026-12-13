import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class HansaticApi implements ICredentialType {
	name = 'hansaticApi';

	displayName = 'Hansatic API';

	icon: Icon = {
		light: 'file:../nodes/Hansatic/hansatic.svg',
		dark: 'file:../nodes/Hansatic/hansatic.dark.svg',
	};

	documentationUrl = 'https://hansatic.com/en/docs';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description: 'Sign in at hansatic.com, click your name, open API and generate a key',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	// The API has no "who am I" call, so ask for a job that cannot exist: a valid
	// key answers "not_found", a wrong one answers "invalid_key".
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://hansatic.com/api/v1',
			url: '/jobs/00000000-0000-0000-0000-000000000000',
			method: 'GET',
			ignoreHttpStatusErrors: true,
		},
		rules: [
			{
				type: 'responseSuccessBody',
				properties: {
					key: 'error.code',
					value: 'invalid_key',
					message: 'Hansatic did not accept this API key',
				},
			},
		],
	};
}
