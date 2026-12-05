import { desc, eq, ilike, or } from 'drizzle-orm';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { db } from '../../db';
import { quotations, type QuotationLineItem } from '../../db/schema';
import { addDaysIsoDate, formatDisplayDate, todayIsoDate } from '../../utils/dates';
import { NotFoundError } from '../../utils/errors';
import { recordAuditLog } from '../audit-logs/audit.service';

async function generateQuotationNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `QT-${year}-`;
  const rows = await db
    .select({ quotationNumber: quotations.quotationNumber })
    .from(quotations)
    .where(ilike(quotations.quotationNumber, `${prefix}%`));

  let maxSeq = 0;
  for (const r of rows) {
    const seq = Number.parseInt(r.quotationNumber.replace(prefix, ''), 10);
    if (!Number.isNaN(seq) && seq > maxSeq) maxSeq = seq;
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export async function listQuotations(search?: string) {
  if (search?.trim()) {
    const q = `%${search.trim()}%`;
    return db
      .select()
      .from(quotations)
      .where(
        or(
          ilike(quotations.quotationNumber, q),
          ilike(quotations.clientName, q),
          ilike(quotations.projectDescription, q)
        )
      )
      .orderBy(desc(quotations.issuedDate), desc(quotations.createdAt));
  }
  return db
    .select()
    .from(quotations)
    .orderBy(desc(quotations.issuedDate), desc(quotations.createdAt));
}

export async function getQuotation(id: string) {
  const [q] = await db.select().from(quotations).where(eq(quotations.id, id)).limit(1);
  if (!q) throw new NotFoundError('Quotation not found');
  return q;
}

function normalizeLineItems(
  items?: Array<{ description: string; quantity: number; unitPrice: number; total?: number }>
): QuotationLineItem[] {
  if (!items || items.length === 0) return [];
  return items
    .filter((i) => i.description.trim().length > 0)
    .map((i) => {
      const qty = Number(i.quantity);
      const price = Number(i.unitPrice);
      const total = Number((qty * price).toFixed(2));
      return {
        description: i.description.trim(),
        quantity: qty,
        unitPrice: price,
        total,
      };
    });
}

export async function createQuotation(
  input: {
    shopId?: string | null;
    clientName: string;
    clientContact: string;
    projectDescription: string;
    quotedAmount: number;
    workingDays: number;
    issuedDate?: string;
    items?: Array<{ description: string; quantity: number; unitPrice: number; total?: number }>;
  },
  actorUserId: string
) {
  const quotationNumber = await generateQuotationNumber();
  const issuedDate = input.issuedDate ?? todayIsoDate();
  const normalizedItems = normalizeLineItems(input.items);
  const computedTotal =
    normalizedItems.length > 0
      ? Number(normalizedItems.reduce((sum, i) => sum + i.total, 0).toFixed(2))
      : Number(input.quotedAmount);

  const [created] = await db
    .insert(quotations)
    .values({
      quotationNumber,
      shopId: input.shopId ?? null,
      clientName: input.clientName.trim(),
      clientContact: input.clientContact.trim(),
      projectDescription: input.projectDescription.trim(),
      quotedAmount: computedTotal.toFixed(2),
      items: normalizedItems.length > 0 ? normalizedItems : null,
      workingDays: input.workingDays,
      validityDays: 15,
      issuedDate,
      createdBy: actorUserId,
    })
    .returning();

  await recordAuditLog({
    actorId: actorUserId,
    module: 'SALES',
    entityType: 'quotation',
    entityId: created.id,
    description: `Generated Quotation #${created.quotationNumber} for ${created.clientName}`,
    statusLabel: 'PDF Ready',
  });

  return created;
}

export async function updateQuotation(
  id: string,
  input: Partial<{
    shopId: string | null;
    clientName: string;
    clientContact: string;
    projectDescription: string;
    quotedAmount: number;
    workingDays: number;
    issuedDate: string;
    items: Array<{ description: string; quantity: number; unitPrice: number; total?: number }>;
  }>,
  actorUserId: string
) {
  const existing = await getQuotation(id);
  const normalizedItems =
    input.items !== undefined ? normalizeLineItems(input.items) : existing.items ?? [];
  const computedTotal =
    input.items !== undefined && normalizedItems.length > 0
      ? Number(normalizedItems.reduce((sum, i) => sum + i.total, 0).toFixed(2))
      : input.quotedAmount !== undefined
        ? Number(input.quotedAmount)
        : Number(existing.quotedAmount);

  const [updated] = await db
    .update(quotations)
    .set({
      shopId: input.shopId !== undefined ? input.shopId : existing.shopId,
      clientName: input.clientName?.trim() ?? existing.clientName,
      clientContact: input.clientContact?.trim() ?? existing.clientContact,
      projectDescription: input.projectDescription?.trim() ?? existing.projectDescription,
      quotedAmount: computedTotal.toFixed(2),
      items:
        input.items !== undefined
          ? normalizedItems.length > 0
            ? normalizedItems
            : null
          : existing.items,
      workingDays: input.workingDays ?? existing.workingDays,
      issuedDate: input.issuedDate ?? existing.issuedDate,
      updatedAt: new Date(),
    })
    .where(eq(quotations.id, id))
    .returning();

  await recordAuditLog({
    actorId: actorUserId,
    module: 'SALES',
    entityType: 'quotation',
    entityId: id,
    description: `Updated Quotation #${updated.quotationNumber} for ${updated.clientName}`,
    statusLabel: 'Updated',
  });

  return updated;
}

export async function generateQuotationPdf(id: string): Promise<{ bytes: Uint8Array; filename: string }> {
  const q = await getQuotation(id);
  const pdfDoc = await PDFDocument.create();
  // A4: 595.28 x 841.89 pt
  const page = pdfDoc.addPage([595.28, 841.89]);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const navy = rgb(20 / 255, 43 / 255, 74 / 255);
  const primaryBlue = rgb(37 / 255, 99 / 255, 235 / 255);
  const textDark = rgb(15 / 255, 23 / 255, 42 / 255);
  const textMuted = rgb(100 / 255, 116 / 255, 139 / 255);
  const borderGray = rgb(226 / 255, 232 / 255, 240 / 255);
  const surfaceLight = rgb(241 / 255, 245 / 255, 249 / 255);

  let y = 785;
  const margin = 48;
  const contentWidth = 595.28 - margin * 2;

  // Header Letterhead
  page.drawText('LoopSpring Technologies & Consultancy PVT LTD', {
    x: margin,
    y,
    size: 13,
    font: fontBold,
    color: textDark,
  });
  page.drawText('Enterprise Software & Business Solutions', {
    x: margin,
    y: y - 16,
    size: 9.5,
    font: fontRegular,
    color: textMuted,
  });

  const validUntil = addDaysIsoDate(q.issuedDate, q.validityDays);
  page.drawText('QUOTATION', {
    x: 455,
    y,
    size: 16,
    font: fontBold,
    color: primaryBlue,
  });
  page.drawText(`#${q.quotationNumber} | ${formatDisplayDate(q.issuedDate)}`, {
    x: 375,
    y: y - 16,
    size: 9,
    font: fontRegular,
    color: textMuted,
  });
  page.drawText(`Valid Until: ${formatDisplayDate(validUntil)} (${q.validityDays} days)`, {
    x: 375,
    y: y - 28,
    size: 8.5,
    font: fontRegular,
    color: textMuted,
  });

  y -= 34;
  page.drawLine({
    start: { x: margin, y },
    end: { x: margin + contentWidth, y },
    thickness: 2,
    color: navy,
  });

  // Prepared For
  y -= 32;
  page.drawText('PREPARED FOR', {
    x: margin,
    y,
    size: 8.5,
    font: fontBold,
    color: textMuted,
  });
  y -= 18;
  page.drawText(q.clientName, {
    x: margin,
    y,
    size: 14,
    font: fontBold,
    color: textDark,
  });
  y -= 16;
  page.drawText(q.clientContact, {
    x: margin,
    y,
    size: 10,
    font: fontRegular,
    color: textMuted,
  });

  // Scope & Pricing Table Header
  y -= 34;
  page.drawRectangle({
    x: margin,
    y: y - 24,
    width: contentWidth,
    height: 26,
    color: surfaceLight,
    borderColor: borderGray,
    borderWidth: 1,
  });
  page.drawText('Project Description', {
    x: margin + 12,
    y: y - 15,
    size: 10,
    font: fontBold,
    color: textDark,
  });
  page.drawText('Timeline', {
    x: margin + 325,
    y: y - 15,
    size: 10,
    font: fontBold,
    color: textDark,
  });
  page.drawText('Amount (INR)', {
    x: margin + 420,
    y: y - 15,
    size: 10,
    font: fontBold,
    color: textDark,
  });

  // Wrap project description cleanly
  const words = q.projectDescription.split(/\s+/);
  const lines: string[] = [];
  let currentLine = '';
  for (const word of words) {
    const test = currentLine ? `${currentLine} ${word}` : word;
    if (fontRegular.widthOfTextAtSize(test, 10) > 290) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = test;
    }
  }
  if (currentLine) lines.push(currentLine);

  const rowHeight = Math.max(54, lines.length * 14 + 24);
  const rowTop = y - 24;
  page.drawRectangle({
    x: margin,
    y: rowTop - rowHeight,
    width: contentWidth,
    height: rowHeight,
    borderColor: borderGray,
    borderWidth: 1,
  });

  lines.forEach((line, idx) => {
    page.drawText(line, {
      x: margin + 12,
      y: rowTop - 18 - idx * 14,
      size: 10,
      font: fontRegular,
      color: textDark,
    });
  });

  page.drawText(`${q.workingDays} Working Days`, {
    x: margin + 325,
    y: rowTop - 18,
    size: 10,
    font: fontRegular,
    color: textDark,
  });

  const formattedAmount = `INR ${Number(q.quotedAmount).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
  page.drawText(formattedAmount, {
    x: margin + 420,
    y: rowTop - 18,
    size: 10.5,
    font: fontBold,
    color: textDark,
  });

  let cursorY = rowTop - rowHeight - 18;
  const lineItems = Array.isArray(q.items) ? q.items : [];
  if (lineItems.length > 0 && cursorY > 230) {
    page.drawRectangle({
      x: margin,
      y: cursorY - 22,
      width: contentWidth,
      height: 22,
      color: surfaceLight,
      borderColor: borderGray,
      borderWidth: 1,
    });
    page.drawText('Item Description', { x: margin + 12, y: cursorY - 14, size: 9, font: fontBold, color: textDark });
    page.drawText('Qty', { x: margin + 290, y: cursorY - 14, size: 9, font: fontBold, color: textDark });
    page.drawText('Unit Price', { x: margin + 350, y: cursorY - 14, size: 9, font: fontBold, color: textDark });
    page.drawText('Total', { x: margin + 430, y: cursorY - 14, size: 9, font: fontBold, color: textDark });
    cursorY -= 22;

    for (const item of lineItems.slice(0, 8)) {
      page.drawRectangle({
        x: margin,
        y: cursorY - 22,
        width: contentWidth,
        height: 22,
        borderColor: borderGray,
        borderWidth: 1,
      });
      page.drawText(item.description.slice(0, 48), { x: margin + 12, y: cursorY - 14, size: 9, font: fontRegular, color: textDark });
      page.drawText(String(item.quantity), { x: margin + 290, y: cursorY - 14, size: 9, font: fontRegular, color: textDark });
      page.drawText(`INR ${Number(item.unitPrice).toLocaleString('en-IN')}`, { x: margin + 350, y: cursorY - 14, size: 9, font: fontRegular, color: textDark });
      page.drawText(`INR ${Number(item.total).toLocaleString('en-IN')}`, { x: margin + 430, y: cursorY - 14, size: 9, font: fontBold, color: textDark });
      cursorY -= 22;
    }
  }

  // Subtotal & Total summary (no GST)
  const summaryY = Math.max(175, cursorY - 14);
  page.drawText('Subtotal:', { x: margin + 340, y: summaryY, size: 9.5, font: fontRegular, color: textMuted });
  page.drawText(formattedAmount, { x: margin + 420, y: summaryY, size: 9.5, font: fontRegular, color: textDark });
  page.drawText('Total:', { x: margin + 340, y: summaryY - 18, size: 11, font: fontBold, color: textDark });
  page.drawText(formattedAmount, { x: margin + 420, y: summaryY - 18, size: 11, font: fontBold, color: primaryBlue });

  // Footer Terms (15-day validity, no GST)
  const footerY = 120;
  page.drawLine({
    start: { x: margin, y: footerY + 26 },
    end: { x: margin + contentWidth, y: footerY + 26 },
    thickness: 1,
    color: borderGray,
  });

  page.drawText('Validity & Terms', {
    x: margin,
    y: footerY + 8,
    size: 9.5,
    font: fontBold,
    color: textDark,
  });
  page.drawText(
    `Quotation valid for ${q.validityDays} days from issue date. Delivery timeline begins upon formal project confirmation.`,
    {
      x: margin,
      y: footerY - 8,
      size: 8.5,
      font: fontRegular,
      color: textMuted,
    }
  );

  page.drawText('Authorized Signatory', {
    x: margin + 370,
    y: footerY + 8,
    size: 9.5,
    font: fontBold,
    color: textDark,
  });
  page.drawText('LoopSpring Technologies & Consultancy PVT LTD', {
    x: margin + 300,
    y: footerY - 8,
    size: 8.5,
    font: fontRegular,
    color: textMuted,
  });

  const bytes = await pdfDoc.save();
  return { bytes, filename: `${q.quotationNumber}.pdf` };
}
