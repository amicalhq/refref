# @refref/id

Prefixed, random row IDs for RefRef entities.

An ID is `<prefix>_<body>`, for example `ws_vsmpzdtjvqjm8`. The body is random lowercase letters and digits from nanoid, which reads the platform CSPRNG. Its length comes from the size class of the entity.

## Usage

```typescript
import { createId } from "@refref/id";

createId("workspace"); // ws_vsmpzdtjvqjm8
createId("project"); // prj_isfxh082amkuk
```

`createId` throws `InvalidEntityError` for a name that is not an entity type. `baseFields` in `@refref/coredb` gives each table its `id` default from `createId`.

## Sizes

The size class is the most IDs that one table can get. The chance of a collision in one table is about n² / (2 · 36^length); each class keeps it near one in a million at its ceiling. A collision fails the insert on the primary key.

| Size        | Ceiling      | Body | Bits | Example                        |
| ----------- | ------------ | ---- | ---- | ------------------------------ |
| config      | 100 thousand | 10   | 52   | `prg_ox2svt2v6p`               |
| account     | 10 million   | 13   | 67   | `ws_vsmpzdtjvqjm8`             |
| participant | 1 billion    | 16   | 83   | `pt_wszg7m1iad5edeog`          |
| fact        | 1 trillion   | 20   | 103  | `ev_b32iqqu2vkpnjj1r44gj`      |
| secret      | n/a          | 25   | 129  | `hd_u0nc0g16svtyk08ao71w24mv7` |

A `handle` ID is a secret: the browser keeps it in a first-party cookie as the only credential of its referral clicks. No other ID gives access by itself.

`ENTITIES` in `src/index.ts` lists the prefix and size of every entity type. To add one, add it there and to the contract table in `src/index.test.ts`. `request` is not a table row: it is the Fastify request id of an API error body.

## Development

```bash
pnpm -F @refref/id type:check
pnpm -F @refref/id test:run
pnpm -F @refref/id lint
```
