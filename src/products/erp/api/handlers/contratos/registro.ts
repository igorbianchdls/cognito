import { withErpHttp } from '@/products/erp/api/http/handler'
import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveErpApiAccess as resolveErpAccess } from '@/products/erp/api/http/access';
import {
  erpErrorResponse,
  erpFailure,
  parseErpBody,
} from "@/products/erp/api/http/responses";
import {
  getSalesContract,
  reviseSalesContract,
  changeSalesContractState,
} from "@/products/erp/server/vendas/salesContracts";
import {
  erpDateSchema,
  erpMoneySchema,
  erpVersionSchema,
} from "@/products/erp/shared/erpTransport";

const changeSchema = z
  .object({
    expectedVersion: erpVersionSchema,
    inicio: erpDateSchema,
    motivo: z.string().trim().min(1).max(1000),
    itens: z
      .array(
        z
          .object({
            id: z.string().regex(/^[1-9]\d*$/),
            quantidade: z.coerce.number().positive(),
            valor_unitario: erpMoneySchema,
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();
type Context = { params: Promise<{ id: string }> };
 async function handleGET(_request: Request, context: Context) {
  try {
    const tenant = await resolveErpAccess("erp.vendas.visualizar");
    if (!tenant) return erpFailure("Acesso negado.", 403);
    const id = z.coerce
      .number()
      .int()
      .positive()
      .parse((await context.params).id);
    return NextResponse.json(await getSalesContract(tenant.tenantId, id));
  } catch (error) {
    return erpErrorResponse(error);
  }
}
 async function handlePATCH(request: Request, context: Context) {
  try {
    const tenant = await resolveErpAccess("erp.vendas.gerenciar");
    if (!tenant) return erpFailure("Acesso negado.", 403);
    const id = z.coerce
        .number()
        .int()
        .positive()
        .parse((await context.params).id),
      values = await parseErpBody(request, corpoAlterar);
    if ('action' in values) return NextResponse.json(await changeSalesContractState({ tenantId: tenant.tenantId, actorId: tenant.sharedUserId, id, ...values }));
    return NextResponse.json(
      await reviseSalesContract({
        tenantId: tenant.tenantId,
        actorId: tenant.sharedUserId,
        id,
        ...values,
      }),
    );
  } catch (error) {
    return erpErrorResponse(error);
  }
}

/** Corpo aceito (também documenta a API v1). */
export const corpoAlterar = z.union([changeSchema, z.object({ action: z.enum(['suspender', 'retomar', 'encerrar']), expectedVersion: erpVersionSchema, motivo: z.string().trim().min(3).max(1000) }).strict()])

export const GET = withErpHttp(handleGET, {"operation":"GET /api/erp/contratos/[id]","authentication":"session","maxBodyBytes":1048576})
export const PATCH = withErpHttp(handlePATCH, {"operation":"PATCH /api/erp/contratos/[id]","authentication":"session","maxBodyBytes":1048576})
