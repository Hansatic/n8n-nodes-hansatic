# n8n-nodes-hansatic

An n8n community node for [Hansatic](https://hansatic.com), a load planner for trucks, vans,
shipping containers, air ULDs and pallets. Send order lines in, get a loading plan back: positions
for every piece, loading meters (LDM), linear feet, EUR pallet positions and total weight.

## Install

In n8n, open **Settings > Community Nodes > Install** and enter `n8n-nodes-hansatic`.

## Credentials

Sign in at [hansatic.com](https://hansatic.com), click your name, open **API** and generate a key.
Paste it into a new **Hansatic API** credential.

## Operations

- **Pack Cargo** - plan a load and wait for the result (usually 5 to 30 seconds).
- **Get Job** - fetch a packing job by ID.
- **List Vehicles** - all vehicle codes with inside dimensions and payload.

## Cargo lines

With **Cargo Source: Input Items**, every input item is one line and all items form one load:

| Field | Required | Meaning |
|---|---|---|
| `length`, `width`, `height` | yes | mm, or inches with imperial units |
| `weight` | yes | kg per piece, or lb |
| `name` | no | Label shown in the plan |
| `quantity` | no | Identical pieces, default 1 |
| `stackable` | no | May cargo rest on top, default true |
| `max_stack` | no | Weight it can bear on top |
| `fragile`, `tiltable` | no | Default false |
| `destination_stop` | no | Delivery stop for multi-stop loading |

If your columns have other names, rename them with a **Set** (Edit Fields) node first.

## Plans and limits

Every account gets a sandbox with 25 successful packs per month and up to 20 pieces per pack.
Saved plans with a shareable link and larger loads need the Enterprise plan. Details are in the
[API documentation](https://hansatic.com/en/docs).
