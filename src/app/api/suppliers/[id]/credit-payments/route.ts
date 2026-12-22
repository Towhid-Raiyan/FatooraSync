import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/config";
import { assertTenantAccess } from "@/lib/billing/require-tenant-access";
import { parseCreditAmount, type CreditAmountParseError } from "@/lib/customers/credit";
import {
  listSupplierCreditPayments,
  parsePageFromUrl,
} from "@/lib/suppliers/credit-profile";
import {
  SupplierCreditPaymentError,
  recordSupplierCreditPayment,
} from "@/lib/suppliers/record-credit-payment";

const MAX_IDEMPOTENCY_KEY = 100;
const MAX_NOTE = 200;

const AMOUNT_ERROR_MESSAGES: Record<CreditAmountParseError, string> = {
  required: "amount is required",
  invalid: "amount must be a valid number",
  not_positive: "amount must be greater than zero",
  too_many_decimals: "amount can have at most 2 decimal places",
  too_large: "amount is too large",
};

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tenantId = session.user.tenantId;
  const blocked = await assertTenantAccess(tenantId);
  if (blocked) return blocked;

  const { id } = await params;
  const page = parsePageFromUrl(request.url);
  const result = await listSupplierCreditPayments(tenantId, id, page);
  if (!result) {
    return NextResponse.json({ error: "Supplier not found" }, { status: 404 });
  }
  return NextResponse.json(result);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.tenantId || !session.user.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tenantId = session.user.tenantId;
  const userId = session.user.id;
  const blocked = await assertTenantAccess(tenantId);
  if (blocked) return blocked;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON", code: "INVALID_JSON" },
      { status: 400 }
    );
  }
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return NextResponse.json(
      { error: "Request body must be a JSON object", code: "INVALID_JSON" },
      { status: 400 }
    );
  }
  const body = rawBody as Record<string, unknown>;

  const idempotencyKey =
    typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
  if (!idempotencyKey || idempotencyKey.length > MAX_IDEMPOTENCY_KEY) {
    return NextResponse.json(
      {
        error: `idempotencyKey is required and must be at most ${MAX_IDEMPOTENCY_KEY} characters`,
        code: "INVALID_IDEMPOTENCY_KEY",
      },
      { status: 400 }
    );
  }

  const parsedAmount = parseCreditAmount(body.amount);
  if (!parsedAmount.ok) {
    return NextResponse.json(
      {
        error: AMOUNT_ERROR_MESSAGES[parsedAmount.error],
        code: "INVALID_AMOUNT",
        reason: parsedAmount.error,
      },
      { status: 400 }
    );
  }

  if (body.method !== "CASH" && body.method !== "BANK") {
    return NextResponse.json(
      { error: "method must be CASH or BANK", code: "INVALID_METHOD" },
      { status: 400 }
    );
  }
  const method = body.method;

  const generateReceipt = body.generateReceipt ?? false;
  if (typeof generateReceipt !== "boolean") {
    return NextResponse.json(
      { error: "generateReceipt must be true or false", code: "INVALID_GENERATE_RECEIPT" },
      { status: 400 }
    );
  }

  if (body.note !== undefined && body.note !== null && typeof body.note !== "string") {
    return NextResponse.json(
      { error: "note must be a string", code: "INVALID_NOTE" },
      { status: 400 }
    );
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > MAX_NOTE) {
    return NextResponse.json(
      { error: `note must be at most ${MAX_NOTE} characters`, code: "INVALID_NOTE" },
      { status: 400 }
    );
  }

  const { id } = await params;
  try {
    const result = await recordSupplierCreditPayment({
      tenantId,
      supplierId: id,
      userId,
      amountCents: parsedAmount.cents,
      method,
      note: note || null,
      generateReceipt,
      idempotencyKey,
    });
    return NextResponse.json(result, { status: result.replayed ? 200 : 201 });
  } catch (err) {
    if (err instanceof SupplierCreditPaymentError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    throw err;
  }
}
