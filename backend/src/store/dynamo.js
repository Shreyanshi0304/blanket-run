// DynamoDB adapter. Translates the store-neutral ops into
// TransactWriteItems with ConditionExpressions, so DynamoDB itself
// rejects a second claim on the same bundle.
// The AWS SDK v3 ships with the Lambda nodejs20.x runtime, so there is
// nothing to bundle.
import { ConflictError } from './ops.js';

export function buildCondition(conds = [], names, values, prefix) {
  return conds
    .map((c, i) => {
      const n = `#${prefix}c${i}`;
      const v = `:${prefix}c${i}`;
      names[n] = c.attr;
      switch (c.op) {
        case 'exists':
          return `attribute_exists(${n})`;
        case 'notExists':
          return `attribute_not_exists(${n})`;
        case 'eq':
          values[v] = c.value;
          return `${n} = ${v}`;
        case 'gte':
          values[v] = c.value;
          return `${n} >= ${v}`;
        case 'in': {
          const list = c.value.map((val, j) => {
            values[`${v}_${j}`] = val;
            return `${v}_${j}`;
          });
          return `${n} IN (${list.join(', ')})`;
        }
        default:
          throw new Error(`Unknown condition op ${c.op}`);
      }
    })
    .join(' AND ');
}

export function buildUpdate({ set = {}, add = {}, remove = [] }, names, values, prefix) {
  const parts = [];
  const sets = Object.entries(set).map(([a, val], i) => {
    names[`#${prefix}s${i}`] = a;
    values[`:${prefix}s${i}`] = val;
    return `#${prefix}s${i} = :${prefix}s${i}`;
  });
  const adds = Object.entries(add).map(([a, val], i) => {
    names[`#${prefix}a${i}`] = a;
    values[`:${prefix}a${i}`] = val;
    return `#${prefix}a${i} :${prefix}a${i}`;
  });
  const rems = remove.map((a, i) => {
    names[`#${prefix}r${i}`] = a;
    return `#${prefix}r${i}`;
  });
  if (sets.length) parts.push(`SET ${sets.join(', ')}`);
  if (adds.length) parts.push(`ADD ${adds.join(', ')}`);
  if (rems.length) parts.push(`REMOVE ${rems.join(', ')}`);
  return parts.join(' ');
}

export function toTransactItems(TableName, ops) {
  return ops.map((op, idx) => {
    const names = {};
    const values = {};
    const p = `o${idx}`;
    const ConditionExpression = buildCondition(op.cond, names, values, p) || undefined;
    const common = () => ({
      TableName,
      ...(ConditionExpression ? { ConditionExpression } : {}),
      ...(Object.keys(names).length ? { ExpressionAttributeNames: names } : {}),
      ...(Object.keys(values).length ? { ExpressionAttributeValues: values } : {}),
    });
    if (op.kind === 'put') return { Put: { Item: op.item, ...common() } };
    if (op.kind === 'check') return { ConditionCheck: { Key: op.key, ...common() } };
    const UpdateExpression = buildUpdate(op, names, values, p);
    return { Update: { Key: op.key, UpdateExpression, ...common() } };
  });
}

export async function createDynamoStore({ tableName = process.env.TABLE_NAME } = {}) {
  const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
  const lib = await import('@aws-sdk/lib-dynamodb');
  const doc = lib.DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });

  return {
    kind: 'dynamodb',
    async get(pk, sk) {
      const r = await doc.send(new lib.GetCommand({ TableName: tableName, Key: { pk, sk }, ConsistentRead: true }));
      return r.Item ?? null;
    },
    async query(pk, { skPrefix = '', desc = false, limit } = {}) {
      const r = await doc.send(
        new lib.QueryCommand({
          TableName: tableName,
          KeyConditionExpression: skPrefix ? 'pk = :pk AND begins_with(sk, :sk)' : 'pk = :pk',
          ExpressionAttributeValues: skPrefix ? { ':pk': pk, ':sk': skPrefix } : { ':pk': pk },
          ScanIndexForward: !desc,
          ConsistentRead: true,
          ...(limit ? { Limit: limit } : {}),
        })
      );
      return r.Items ?? [];
    },
    async scanAll({ excludeTypes = [] } = {}) {
      const out = [];
      let ExclusiveStartKey;
      do {
        const params = { TableName: tableName, ConsistentRead: true, ExclusiveStartKey };
        if (excludeTypes.length) {
          params.FilterExpression = excludeTypes.map((_, i) => `#t <> :t${i}`).join(' AND ');
          params.ExpressionAttributeNames = { '#t': 'type' };
          params.ExpressionAttributeValues = Object.fromEntries(excludeTypes.map((t, i) => [`:t${i}`, t]));
        }
        const r = await doc.send(new lib.ScanCommand(params));
        out.push(...(r.Items ?? []));
        ExclusiveStartKey = r.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return out;
    },
    async put(item) {
      await doc.send(new lib.PutCommand({ TableName: tableName, Item: item }));
    },
    async clear() {
      const all = await this.scanAll();
      for (let i = 0; i < all.length; i += 25) {
        await doc.send(
          new lib.BatchWriteCommand({
            RequestItems: {
              [tableName]: all.slice(i, i + 25).map((it) => ({ DeleteRequest: { Key: { pk: it.pk, sk: it.sk } } })),
            },
          })
        );
      }
    },
    async transact(ops) {
      try {
        await doc.send(new lib.TransactWriteCommand({ TransactItems: toTransactItems(tableName, ops) }));
      } catch (err) {
        if (err.name === 'TransactionCanceledException') {
          const reasons = (err.CancellationReasons || []).map((r) => r.Code || 'None');
          throw new ConflictError(reasons.length ? reasons : ops.map(() => 'TransactionConflict'));
        }
        throw err;
      }
    },
  };
}
