import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { Pool } from "pg";
import { AsyncLocalStorage } from "node:async_hooks";

import { getErpDatabaseContext } from "@/lib/erpDatabaseContext";
import { normalizeTimeZone } from "@/products/erp/shared/businessDate";
export type SQLClient = {
  query: (
    sql: string,
    params?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>;
  release: () => void;
};

let pool: InstanceType<typeof Pool> | null = null;
const transactionStorage = new AsyncLocalStorage<{
  client: SQLClient;
  tenantId: number;
  userId: number;
  readOnly?: boolean;
  portalContador?: boolean;
}>();

/** Transacao cujos efeitos automaticos rodam, neste momento, com o papel do servidor. */
const systemEffectsStorage = new AsyncLocalStorage<object>();
/** Aplica empresa e pessoa na transacao aberta; a conferencia da capacidade le esse contexto. */
const contextAppliers = new WeakMap<object, () => Promise<void>>();

/**
 * Efeitos automaticos de uma operacao em outras areas (ex.: confirmar a venda gera as parcelas e reserva o estoque).
 * Quem executa precisa da capacidade da operacao, conferida aqui no banco, e nao a de cada area atingida: sob o papel
 * restrito, o RLS esconderia essas linhas e a gravacao "daria certo" sem alterar nada.
 *
 * Regras de uso: carregue e trave o documento ANTES, fora daqui (e ali que valem o escopo por vendedor e o acesso ao
 * modulo), e passe somente os efeitos dele em `fn`. A empresa continua conferida em toda consulta.
 */
export async function runErpSystemEffects<T>(
  client: Pick<SQLClient, "query">,
  capability: string,
  fn: () => Promise<T>,
): Promise<T> {
  const context = getErpDatabaseContext();
  // Sem contexto de pessoa (rotinas do servidor), a transacao ja usa o papel do servidor.
  if (!context) return fn();
  // Operação delegada: a capacidade dela já foi conferida no começo desta transação.
  if (delegatedStorage.getStore()) return systemEffectsStorage.run(client, fn);
  await contextAppliers.get(client)?.();
  const allowed =
    !context.portalContador &&
    (
      await client.query(
        "SELECT shared.has_erp_capability($1::bigint, $2::text) AS ok",
        [context.tenantId, capability],
      )
    ).rows[0]?.ok === true;
  if (!allowed)
    throw Object.assign(new Error(`Sem a capacidade ${capability}.`), {
      code: "42501",
    });
  return systemEffectsStorage.run(client, fn);
}

/**
 * Operação delegada: a pessoa tem `capability` (conferida no banco em cada transação) e a operação inteira roda com o
 * papel do servidor, inclusive as funções de venda, estoque, financeiro e nota chamadas dentro dela. Serve a quem só pode
 * fazer aquela operação, como o operador do PDV, que vende sem ter acesso às áreas de vendas e financeiro.
 *
 * Regras de uso: `fn` decide tudo o que o RLS decidiria (de quem é o turno, qual venda pode ser vista). A empresa
 * continua conferida em toda consulta. Não pode começar dentro de uma transação já aberta.
 */
const delegatedStorage = new AsyncLocalStorage<{ capability: string }>();
export function runErpDelegated<T>(
  capability: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (!getErpDatabaseContext())
    throw new Error("Operação delegada exige contexto ERP autenticado.");
  if (getErpTransactionClient())
    throw new Error("Operação delegada não pode começar dentro de uma transação.");
  return delegatedStorage.run({ capability }, fn);
}
export const isErpDelegated = () => Boolean(delegatedStorage.getStore());
/** Aplica a empresa e a pessoa, volta ao papel do servidor (o restrito não lê o schema shared) e confere a capacidade. */
async function applyDelegation(
  client: Pick<SQLClient, "query">,
  context: Parameters<typeof applyErpRuntimeContext>[1],
  capability: string,
) {
  await applyErpRuntimeContext(client, context);
  await client.query("RESET ROLE");
  const allowed =
    !context.portalContador &&
    (
      await client.query(
        "SELECT shared.has_erp_capability($1::bigint, $2::text) AS ok",
        [context.tenantId, capability],
      )
    ).rows[0]?.ok === true;
  if (!allowed)
    throw Object.assign(new Error(`Sem a capacidade ${capability}.`), {
      code: "42501",
    });
}

/** Reutiliza uma transacao aberta; operacoes compostas nao podem confirmar parcialmente. */
export function runWithErpTransactionClient<T>(
  client: SQLClient,
  fn: () => Promise<T>,
): Promise<T> {
  const context = getErpDatabaseContext();
  if (!context || context.readOnly)
    throw new Error(
      "Transacao composta exige contexto ERP autenticado de escrita.",
    );
  return transactionStorage.run(
    {
      client,
      tenantId: context.tenantId,
      userId: context.userId,
      readOnly: false,
      portalContador: context.portalContador,
    },
    fn,
  );
}
/** Todas as páginas da exportação usam o mesmo retrato do banco. */
export async function runWithErpReadSnapshot<T>(
  fn: () => Promise<T>,
): Promise<T> {
  const context = getErpDatabaseContext();
  if (!context?.readOnly)
    throw new Error("Snapshot exige contexto autenticado de leitura.");
  if (getErpTransactionClient()) return fn();
  return withTransaction(async (client) => {
    await client.query(
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    return transactionStorage.run(
      {
        client,
        tenantId: context.tenantId,
        userId: context.userId,
        readOnly: true,
        portalContador: context.portalContador,
      },
      fn,
    );
  });
}
export function getErpTransactionClient(): SQLClient | undefined {
  const transaction = transactionStorage.getStore();
  if (!transaction) return undefined;
  const context = getErpDatabaseContext();
  if (
    context?.tenantId !== transaction.tenantId ||
    context?.userId !== transaction.userId ||
    Boolean(context.readOnly) !== Boolean(transaction.readOnly) ||
    Boolean(context.portalContador) !== Boolean(transaction.portalContador)
  )
    throw new Error("Contexto diferente da transacao composta.");
  return transaction.client;
}

export type PostgresPoolConfig = {
  connectionString: string;
  max: number;
  connectionTimeoutMillis?: number;
  idleTimeoutMillis?: number;
  ssl?: { ca: string; rejectUnauthorized: boolean };
};

export function assertErpTenantScopedQuery(sql: string, params?: unknown[]) {
  if (!/\berp\.[a-z_][a-z0-9_]*/i.test(sql)) return;
  const tenantId = Number(params?.[0] || 0);
  if (
    !Number.isInteger(tenantId) ||
    tenantId <= 0 ||
    !/\bempresa_id\b/i.test(sql) ||
    !/\$1\b/.test(sql)
  ) {
    throw new Error("Consulta ERP sem escopo de empresa explicito.");
  }
  const context = getErpDatabaseContext();
  if (!context && process.env.ERP_ALLOW_PRIVILEGED_DB_CONTEXT !== "true") {
    throw new Error("Consulta ERP sem contexto autenticado de tenant.");
  }
  if (context && context.tenantId !== tenantId) {
    throw new Error(
      "Consulta ERP tentou acessar um tenant diferente do contexto autenticado.",
    );
  }
}

function isLocalDatabase(hostname: string) {
  return ["localhost", "127.0.0.1", "::1"].includes(hostname);
}

export function buildPostgresPoolConfig(
  connectionString: string,
): PostgresPoolConfig {
  const url = new URL(connectionString);
  if (isLocalDatabase(url.hostname)) return { connectionString, max: 5 };

  const certificatePath = process.env.SUPABASE_DB_CA_FILE
    ? resolve(process.env.SUPABASE_DB_CA_FILE)
    : resolve(process.cwd(), "certificates", "supabase-prod-ca-2021.crt");
  const certificate =
    process.env.SUPABASE_DB_CA?.replaceAll("\\n", "\n") ||
    (existsSync(certificatePath) ? readFileSync(certificatePath, "utf8") : "");
  if (!certificate) {
    throw new Error(
      "Certificado CA do Supabase nao configurado. Defina SUPABASE_DB_CA ou SUPABASE_DB_CA_FILE.",
    );
  }

  for (const key of ["sslmode", "sslrootcert", "sslcert", "sslkey"])
    url.searchParams.delete(key);
  return {
    connectionString: url.toString(),
    // A Vercel instance shares this pool across concurrent requests. Keep it
    // small and release idle connections instead of holding session slots.
    max: 2,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 5000,
    ssl: { ca: certificate, rejectUnauthorized: true },
  };
}

/**
 * Sem estes ouvintes, uma conexao derrubada pelo banco (reinicio, pooler, rede) encerra o processo inteiro, com todos os
 * pedidos dele. A consulta em andamento continua recebendo o erro; aqui so se evita a queda e se registra o motivo.
 */
type ConnectionEvents = {
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "connect", listener: (client: ConnectionEvents) => void): unknown;
};
export function watchPool<T>(pool: T): T {
  const report = (error: Error) =>
    console.error(JSON.stringify({ scope: "postgres", code: "CONEXAO_PERDIDA", message: error.message }));
  const events = pool as unknown as ConnectionEvents;
  events.on("connect", (client) => { client.on("error", report); });
  events.on("error", report);
  return pool;
}

function getPool() {
  if (!process.env.SUPABASE_DB_URL) {
    throw new Error("SUPABASE_DB_URL não está configurada");
  }

  if (!pool) {
    pool = watchPool(new Pool(buildPostgresPoolConfig(process.env.SUPABASE_DB_URL)));
  }

  return pool;
}

export async function runQuery<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
): Promise<T[]> {
  assertErpTenantScopedQuery(sql, params);
  const transactionClient = getErpTransactionClient();
  if (transactionClient)
    return (await transactionClient.query(sql, params)).rows as T[];
  const client = await getPool().connect();
  try {
    const context = getErpDatabaseContext();
    if (/\berp\.[a-z_][a-z0-9_]*/i.test(sql) && context) {
      await client.query("BEGIN");
      try {
        const delegated = delegatedStorage.getStore();
        if (delegated)
          await applyDelegation(client, context, delegated.capability);
        else await applyErpRuntimeContext(client, context);
        const result = await client.query(sql, params);
        await client.query("COMMIT");
        return result.rows as T[];
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    }
    const result = await client.query(sql, params);
    return result.rows as T[];
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export async function withTransaction<T>(
  fn: (client: SQLClient) => Promise<T>,
): Promise<T> {
  const transactionClient = getErpTransactionClient();
  if (transactionClient) return fn(transactionClient);
  const transactionContext = getErpDatabaseContext();
  const delegated = delegatedStorage.getStore();
  const rawClient = await getPool().connect();
  // O contexto da empresa vale para a transação inteira: aplica uma vez e só alterna o papel
  // quando uma consulta fora do schema erp (shared/plugin) precisa do papel do servidor.
  let configured = false,
    restricted = false,
    systemEffects = false;
  async function restrict(context: NonNullable<typeof transactionContext>) {
    if (restricted) return;
    if (configured)
      await rawClient.query("SELECT set_config('role', 'erp_runtime', true)");
    else {
      await applyErpRuntimeContext(rawClient, context);
      configured = true;
    }
    restricted = true;
  }
  async function unrestrict() {
    if (!restricted) return;
    await rawClient.query("RESET ROLE");
    restricted = false;
  }
  // Uma consulta por vez: o papel é da conexão, e consultas simultâneas (Promise.all) com papéis diferentes
  // poderiam rodar com o papel uma da outra.
  let queue: Promise<unknown> = Promise.resolve();
  function enqueue<R>(run: () => Promise<R>): Promise<R> {
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  }
  const client: SQLClient = {
    query: (sql, params) => enqueue(() => execute(sql, params)),
    release: () => rawClient.release(),
  };
  async function execute(sql: string, params?: unknown[]) {
    assertErpTenantScopedQuery(sql, params);
    const context = getErpDatabaseContext();
    if (
      context?.tenantId !== transactionContext?.tenantId ||
      context?.userId !== transactionContext?.userId
    ) {
      throw new Error("O contexto autenticado mudou durante a transacao.");
    }
    if (/\berp\.[a-z_][a-z0-9_]*/i.test(sql) && context && !delegated) {
      if (systemEffectsStorage.getStore() === client) {
        if (!configured) await restrict(context);
        await unrestrict();
        systemEffects = true;
      } else await restrict(context);
      return (await rawClient.query(sql, params)) as {
        rows: Record<string, unknown>[];
      };
    }
    if (restricted && !/^\s*(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) {
      await unrestrict();
    }
    return rawClient.query(sql, params) as Promise<{
      rows: Record<string, unknown>[];
    }>;
  }
  if (transactionContext)
    contextAppliers.set(client, () =>
      enqueue(async () => {
        if (!configured) await restrict(transactionContext);
      }),
    );
  try {
    await client.query("BEGIN");
    try {
      if (delegated && transactionContext)
        await applyDelegation(
          rawClient,
          transactionContext,
          delegated.capability,
        );
      const result = await fn(client);
      // Constraints diferidas tambem devem executar sob o contexto restrito, exceto quando houve efeitos em outras
      // areas: ali a conferencia precisa enxergar as linhas que a propria operacao gravou.
      if (transactionContext && !delegated) {
        if (systemEffects) await unrestrict();
        else await restrict(transactionContext);
      }
      await client.query("COMMIT");
      return result;
    } catch (err) {
      try {
        await rawClient.query("ROLLBACK");
      } catch {}
      throw err;
    }
  } finally {
    client.release();
  }
}

async function applyErpRuntimeContext(
  client: Pick<SQLClient, "query">,
  context: {
    tenantId: number;
    userId: number;
    statementTimeoutMs?: number;
    readOnly?: boolean;
    timeZone?: string;
    portalContador?: boolean;
  },
) {
  // Uma ida ao banco: somente leitura, tempo limite, empresa, usuário, fuso e papel restrito,
  // todos com escopo da transação. app.erp_time_zone converte timestamps em datas da empresa.
  const timeout = context.statementTimeoutMs !== undefined;
  const settings = [
    ...(context.readOnly
      ? ["set_config('transaction_read_only', 'on', true)"]
      : []),
    ...(timeout ? ["set_config('statement_timeout', $4, true)"] : []),
    "set_config('app.erp_empresa_id', $1, true)",
    "set_config('app.erp_tenant_id', $1, true)",
    "set_config('app.erp_user_id', $2, true)",
    "set_config('app.erp_time_zone', $3, true)",
    `set_config('app.portal_contador', '${context.portalContador ? "true" : "false"}', true)`,
    "set_config('role', 'erp_runtime', true)",
  ];
  await client.query(`SELECT ${settings.join(", ")}`, [
    String(context.tenantId),
    String(context.userId),
    normalizeTimeZone(context.timeZone),
    ...(timeout ? [String(context.statementTimeoutMs)] : []),
  ]);
}

function assertSafeIdentifier(identifier: string, label: string) {
  if (!/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/i.test(identifier)) {
    throw new Error(`${label} inválido: ${identifier}`);
  }
}

export async function alignTableIdSequenceWithClient(
  client: Pick<SQLClient, "query">,
  table: string,
  column = "id",
): Promise<void> {
  assertSafeIdentifier(table, "table");
  assertSafeIdentifier(column, "column");

  const seqRes = await client.query(
    `SELECT pg_get_serial_sequence($1, $2) AS seq`,
    [table, column],
  );
  const seq = String(seqRes.rows?.[0]?.seq || "");
  if (!seq) return;

  const maxRes = await client.query(
    `SELECT COALESCE(MAX(${column}), 0)::bigint AS max_id FROM ${table}`,
  );
  const maxId = Number(maxRes.rows?.[0]?.max_id || 0);
  await client.query(`SELECT setval($1, $2, true)`, [seq, Math.max(1, maxId)]);
}
