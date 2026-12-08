import { desc, eq, getTableColumns, ilike, or } from 'drizzle-orm';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { db } from '../../db';
import {
  quotations,
  shops,
  type QuotationDescriptionPoint,
  type QuotationLineItem,
} from '../../db/schema';
import { formatDisplayDate, todayIsoDate } from '../../utils/dates';
import { BadRequestError, NotFoundError } from '../../utils/errors';
import { getCompanyDetails, getCompanyDetailsVersion } from '../settings/company-details.service';
import { recordAuditLog } from '../audit-logs/audit.service';
import { getShopSalesPersonDetails } from './shops.service';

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
  const selection = { ...getTableColumns(quotations), shopName: shops.shopName };
  const query = db
    .select(selection)
    .from(quotations)
    .leftJoin(shops, eq(quotations.shopId, shops.id));
  if (search?.trim()) {
    const q = `%${search.trim()}%`;
    return query
      .where(
        or(
          ilike(quotations.quotationNumber, q),
          ilike(quotations.clientName, q),
          ilike(quotations.projectDescription, q),
          ilike(shops.shopName, q)
        )
      )
      .orderBy(desc(quotations.issuedDate), desc(quotations.createdAt));
  }
  return query.orderBy(desc(quotations.issuedDate), desc(quotations.createdAt));
}

export async function getQuotation(id: string) {
  const [q] = await db.select().from(quotations).where(eq(quotations.id, id)).limit(1);
  if (!q) throw new NotFoundError('Quotation not found');
  return q;
}

export async function getQuotationCompanyDetails(id: string) {
  const quotation = await getQuotation(id);
  return getCompanyDetailsVersion(quotation.companyDetailsVersionId);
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

function normalizeDescriptionPoints(points?: QuotationDescriptionPoint[]): QuotationDescriptionPoint[] {
  if (!points) return [];
  const normalized = points.map((point) => ({
    description: point.description.trim(),
    ...(point.amount !== undefined && point.amount !== null
      ? { amount: Number(Number(point.amount).toFixed(2)) }
      : {}),
  }));
  if (normalized.length === 0 || normalized.some((point) => !point.description)) {
    throw new BadRequestError('Add at least one quotation description point');
  }
  if (normalized.some((point) => point.amount !== undefined && (!Number.isFinite(point.amount) || point.amount < 0))) {
    throw new BadRequestError('Point amounts must be non-negative numbers');
  }
  return normalized;
}

function totalFromDescriptionPoints(points: QuotationDescriptionPoint[]): number {
  const total = Number(points.reduce((sum, point) => sum + (point.amount ?? 0), 0).toFixed(2));
  if (!Number.isFinite(total) || total > 9999999999.99) {
    throw new BadRequestError('Quotation total exceeds the supported maximum amount');
  }
  return total;
}

function normalizeProjectAmount(amount: number): number {
  const normalized = Number(Number(amount).toFixed(2));
  if (!Number.isFinite(normalized) || normalized < 0 || normalized > 9999999999.99) {
    throw new BadRequestError('Total Project Amount must be a valid non-negative amount');
  }
  return normalized;
}

function assertBreakdownWithinProjectTotal(points: QuotationDescriptionPoint[], projectAmount: number) {
  if (totalFromDescriptionPoints(points) > projectAmount) {
    throw new BadRequestError('Point amount breakdown cannot exceed the total project amount');
  }
}

function assertValidUntil(issuedDate: string, validUntil: string) {
  const isRealDate = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!isRealDate(issuedDate) || !isRealDate(validUntil) || validUntil < issuedDate) {
    throw new BadRequestError('Valid Until Date cannot be earlier than the quotation date');
  }
}

export async function createQuotation(
  input: {
    shopId?: string | null;
    clientName: string;
    clientContact: string;
    clientEmail?: string | null;
    clientAddress?: string | null;
    salespersonName?: string | null;
    salespersonPhone?: string | null;
    projectName?: string | null;
    projectAmount?: number;
    projectTimeline?: string | null;
    projectDescription?: string;
    quotedAmount?: number;
    workingDays?: number;
    issuedDate?: string;
    validUntil: string;
    descriptionPoints?: QuotationDescriptionPoint[];
    items?: Array<{ description: string; quantity: number; unitPrice: number; total?: number }>;
  },
  actorUserId: string
) {
  const quotationNumber = await generateQuotationNumber();
  const issuedDate = input.issuedDate ?? todayIsoDate();
  const validUntil = input.validUntil;
  assertValidUntil(issuedDate, validUntil);
  const normalizedItems = normalizeLineItems(input.items);
  const legacyDescription = input.projectDescription?.trim() ?? '';
  const descriptionPoints = input.descriptionPoints
    ? normalizeDescriptionPoints(input.descriptionPoints)
    : normalizeDescriptionPoints(
        normalizedItems.length > 0
          ? [
              { description: legacyDescription },
              ...normalizedItems.map((item) => ({ description: item.description, amount: item.total })),
            ]
          : [{ description: legacyDescription, amount: input.quotedAmount ?? 0 }]
      );
  const breakdownTotal = input.descriptionPoints
    ? totalFromDescriptionPoints(descriptionPoints)
    : normalizedItems.length > 0
      ? Number(normalizedItems.reduce((sum, i) => sum + i.total, 0).toFixed(2))
      : Number(input.quotedAmount ?? 0);
  const computedTotal = normalizeProjectAmount(input.projectAmount ?? breakdownTotal);
  assertBreakdownWithinProjectTotal(descriptionPoints, computedTotal);
  const projectDescription = legacyDescription || descriptionPoints.map((p) => p.description).join('\n');
  const company = await getCompanyDetails();
  const salespersonSnapshot = input.shopId
    ? await getShopSalesPersonDetails(input.shopId)
    : null;

  const [created] = await db
    .insert(quotations)
    .values({
      quotationNumber,
      shopId: input.shopId ?? null,
      clientName: input.clientName.trim(),
      clientContact: input.clientContact.trim(),
      clientEmail: input.clientEmail?.trim() || null,
      clientAddress: input.clientAddress?.trim() || null,
      salespersonName: salespersonSnapshot
        ? salespersonSnapshot.salespersonName.trim() || null
        : input.salespersonName?.trim() || null,
      salespersonPhone: salespersonSnapshot
        ? salespersonSnapshot.salespersonPhone.trim() || null
        : input.salespersonPhone?.trim() || null,
      projectName: input.projectName?.trim() || null,
      projectAmount: computedTotal.toFixed(2),
      projectTimeline: input.projectTimeline?.trim() || null,
      companyDetailsVersionId: company.versionId ?? null,
      projectDescription,
      descriptionPoints,
      quotedAmount: computedTotal.toFixed(2),
      items: normalizedItems.length > 0 ? normalizedItems : null,
      workingDays: input.workingDays ?? 1,
      validityDays: 15,
      issuedDate,
      validUntil,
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
    clientEmail: string | null;
    clientAddress: string | null;
    salespersonName: string | null;
    salespersonPhone: string | null;
    projectName: string | null;
    projectAmount: number;
    projectTimeline: string | null;
    projectDescription: string;
    quotedAmount: number;
    workingDays: number;
    issuedDate: string;
    validUntil: string;
    descriptionPoints: QuotationDescriptionPoint[];
    items: Array<{ description: string; quantity: number; unitPrice: number; total?: number }>;
  }>,
  actorUserId: string
) {
  const existing = await getQuotation(id);
  const issuedDate = input.issuedDate ?? existing.issuedDate;
  const validUntil = input.validUntil ?? existing.validUntil;
  assertValidUntil(issuedDate, validUntil);
  const normalizedItems =
    input.items !== undefined ? normalizeLineItems(input.items) : existing.items ?? [];
  const legacyChanged =
    input.items !== undefined || input.projectDescription !== undefined || input.quotedAmount !== undefined;
  const descriptionPoints = input.descriptionPoints !== undefined
    ? normalizeDescriptionPoints(input.descriptionPoints)
    : legacyChanged
      ? normalizeDescriptionPoints(
          normalizedItems.length > 0
            ? [
                { description: input.projectDescription?.trim() ?? existing.projectDescription },
                ...normalizedItems.map((item) => ({ description: item.description, amount: item.total })),
              ]
            : [{
                description: input.projectDescription?.trim() ?? existing.projectDescription,
                amount: input.quotedAmount ?? Number(existing.quotedAmount),
              }]
        )
      : existing.descriptionPoints ?? [];
  const legacyComputedTotal =
    input.descriptionPoints !== undefined
      ? totalFromDescriptionPoints(descriptionPoints)
      : input.items !== undefined && normalizedItems.length > 0
      ? Number(normalizedItems.reduce((sum, i) => sum + i.total, 0).toFixed(2))
      : input.quotedAmount !== undefined
        ? Number(input.quotedAmount)
        : Number(existing.projectAmount ?? existing.quotedAmount);
  const computedTotal = normalizeProjectAmount(
    input.projectAmount ?? input.quotedAmount ?? legacyComputedTotal
  );
  assertBreakdownWithinProjectTotal(descriptionPoints, computedTotal);

  const [updated] = await db
    .update(quotations)
    .set({
      shopId: input.shopId !== undefined ? input.shopId : existing.shopId,
      clientName: input.clientName?.trim() ?? existing.clientName,
      clientContact: input.clientContact?.trim() ?? existing.clientContact,
      clientEmail: input.clientEmail !== undefined ? input.clientEmail?.trim() || null : existing.clientEmail,
      clientAddress: input.clientAddress !== undefined ? input.clientAddress?.trim() || null : existing.clientAddress,
      salespersonName: input.salespersonName !== undefined ? input.salespersonName?.trim() || null : existing.salespersonName,
      salespersonPhone: input.salespersonPhone !== undefined ? input.salespersonPhone?.trim() || null : existing.salespersonPhone,
      projectName: input.projectName !== undefined ? input.projectName?.trim() || null : existing.projectName,
      projectAmount: computedTotal.toFixed(2),
      projectTimeline: input.projectTimeline !== undefined ? input.projectTimeline?.trim() || null : existing.projectTimeline,
      projectDescription:
        input.projectDescription?.trim() ??
        (input.descriptionPoints !== undefined
          ? descriptionPoints.map((point) => point.description).join('\n')
          : existing.projectDescription),
      descriptionPoints,
      quotedAmount: computedTotal.toFixed(2),
      items:
        input.items !== undefined
          ? normalizedItems.length > 0
            ? normalizedItems
            : null
          : existing.items,
      workingDays: input.workingDays ?? existing.workingDays,
      issuedDate,
      validUntil,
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
  const company = await getQuotationCompanyDetails(id);
  const pdfDoc = await PDFDocument.create();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const navy = rgb(30 / 255, 25 / 255, 48 / 255);
  const brandPurple = rgb(109 / 255, 47 / 255, 205 / 255);
  const brandPink = rgb(195 / 255, 62 / 255, 195 / 255);
  const textDark = rgb(15 / 255, 23 / 255, 42 / 255);
  const textMuted = rgb(100 / 255, 116 / 255, 139 / 255);
  const borderGray = rgb(226 / 255, 232 / 255, 240 / 255);
  const surfaceLight = rgb(241 / 255, 245 / 255, 249 / 255);
  const logoPath = 'M11.1 10.5C7.6 10.5 5 13 5 16C5 19 7.6 21.5 11.1 21.5C13.8 21.5 15.2 19.6 16 16C16.8 12.4 18.2 10.5 20.9 10.5C24.4 10.5 27 13 27 16C27 19 24.4 21.5 20.9 21.5C18.2 21.5 16.8 19.6 16 16C15.2 12.4 13.8 10.5 11.1 10.5Z';
  const width = 595.28;
  const height = 841.89;
  const margin = 48;
  const contentWidth = width - margin * 2;
  const points = Array.isArray(q.descriptionPoints) && q.descriptionPoints.length > 0
    ? q.descriptionPoints
    : [{ description: q.projectDescription, amount: Number(q.quotedAmount) }];
  const total = Number(q.projectAmount ?? q.quotedAmount);
  const formatAmount = (amount: number) => `INR ${Number(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const wrapText = (text: string, maxWidth: number, size: number) => {
    const lines: string[] = [];
    for (const paragraph of text.split(/\r?\n/)) {
      let line = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        let remaining = word;
        while (remaining && fontRegular.widthOfTextAtSize(remaining, size) > maxWidth) {
          let splitAt = 1;
          while (splitAt < remaining.length && fontRegular.widthOfTextAtSize(remaining.slice(0, splitAt + 1), size) <= maxWidth) splitAt++;
          const chunk = remaining.slice(0, splitAt);
          if (line) lines.push(line);
          lines.push(chunk);
          line = '';
          remaining = remaining.slice(splitAt);
        }
        if (!remaining) continue;
        const candidate = line ? `${line} ${remaining}` : remaining;
        if (line && fontRegular.widthOfTextAtSize(candidate, size) > maxWidth) {
          lines.push(line);
          line = remaining;
        } else line = candidate;
      }
      lines.push(line);
    }
    return lines;
  };
  let page = pdfDoc.addPage([width, height]);
  let y = height - 48;
  const drawPageHeader = async (firstPage: boolean) => {
    y = height - 48;
    // Reuse the exact LoopSpring infinity path and add the purple-to-pink brand accent.
    page.drawSvgPath(logoPath, { x: margin - 2, y: y - 22, scale: 0.72, borderColor: brandPurple, borderWidth: 2.4 });
    for (let i = 0; i < 40; i++) {
      const t = i / 39;
      page.drawRectangle({ x: margin + i * (contentWidth / 40), y: height - 18, width: contentWidth / 40 + 0.5, height: 4, color: rgb((109 + 86 * t) / 255, (47 + 15 * t) / 255, (205 - 10 * t) / 255) });
    }
    if (firstPage) {
      const companyNameLines = wrapText(company.companyName || 'Company Name', 330, 14);
      const companyLines = [
        ...companyNameLines,
        ...wrapText(company.companyAddress, 330, 9),
        ...(company.companyEmail ? [`Email: ${company.companyEmail}`] : []),
        ...(company.companyPhone ? [`Phone: ${company.companyPhone}`] : []),
      ].filter(Boolean);
      companyLines.forEach((line, index) => {
        const isCompanyName = index < companyNameLines.length;
        page.drawText(line, {
          x: margin + 24,
          y: y - index * 14,
          size: isCompanyName ? 14 : 9,
          font: isCompanyName ? fontBold : fontRegular,
          color: isCompanyName ? textDark : textMuted,
        });
      });
      const metaX = 385;
      page.drawText('QUOTATION', { x: metaX, y, size: 15, font: fontBold, color: brandPurple });
      page.drawText(`#${q.quotationNumber}`, { x: metaX, y: y - 18, size: 9, font: fontRegular, color: textDark });
      page.drawText(`Date: ${formatDisplayDate(q.issuedDate)}`, { x: metaX, y: y - 32, size: 8.5, font: fontRegular, color: textMuted });
      page.drawText(`Valid Until: ${formatDisplayDate(q.validUntil)}`, { x: metaX, y: y - 45, size: 8.5, font: fontRegular, color: textMuted });
      const bankLines = [`Bank: ${company.bankName}`, `Account Holder: ${company.accountHolderName}`, `Account Number: ${company.accountNumber}`, `IFSC: ${company.ifscCode}`, ...(company.upiId ? [`UPI Number: ${company.upiId}`] : [])].filter((line) => !line.endsWith(': '));
      const bankTop = y - Math.max(58, companyLines.length * 14 + 12);
      let bankCursor = bankTop;
      if (bankLines.length > 0) {
        page.drawText('BANK AND PAYMENT INFORMATION', { x: margin, y: bankCursor + 11, size: 8, font: fontBold, color: brandPurple });
      }
      for (const line of bankLines) {
        for (const wrappedLine of wrapText(line, 400, 8)) {
          page.drawText(wrappedLine, { x: margin, y: bankCursor, size: 8, font: fontRegular, color: textMuted });
          bankCursor -= 10;
        }
      }
      if (company.upiQrDataUrl) {
        try {
          const match = /^data:image\/(png|jpeg);base64,(.+)$/.exec(company.upiQrDataUrl);
          if (match) {
            const bytes = Buffer.from(match[2], 'base64');
            const image = match[1] === 'png' ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
            page.drawImage(image, { x: width - margin - 78, y: bankTop - 62, width: 70, height: 70 });
            page.drawText('UPI', { x: width - margin - 78, y: bankTop - 70, size: 7, font: fontRegular, color: textMuted });
          }
        } catch {
          // Ignore invalid legacy image data so the quotation remains downloadable.
        }
      }
      const headerBottom = Math.min(bankCursor - 2, bankTop - (company.upiQrDataUrl ? 82 : 12));
      y = headerBottom - 20;
      page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 2, color: navy });
      y -= 25;
      const clientNameLines = wrapText(q.clientName, contentWidth, 12);
      const clientContactLines = wrapText(q.clientContact, contentWidth, 9);
      const clientEmailLines = q.clientEmail ? wrapText(q.clientEmail, contentWidth, 9) : [];
      const clientAddressLines = q.clientAddress ? wrapText(q.clientAddress, contentWidth, 9) : [];
      const salespersonNameLines = q.salespersonName ? wrapText(`Salesperson: ${q.salespersonName}`, contentWidth, 9) : [];
      const salespersonPhoneLines = q.salespersonPhone ? wrapText(`Salesperson Phone: ${q.salespersonPhone}`, contentWidth, 9) : [];
      const projectNameLines = q.projectName ? wrapText(`Project: ${q.projectName}`, contentWidth, 9) : [];
      const timelineLines = q.projectTimeline ? wrapText(`Project Timeline: ${q.projectTimeline}`, contentWidth, 9) : [];
      const clientDetailsHeight = 17 + clientNameLines.length * 15 +
        (clientContactLines.length + clientEmailLines.length + clientAddressLines.length + salespersonNameLines.length + salespersonPhoneLines.length + projectNameLines.length + timelineLines.length) * 12 + 36;
      if (y - clientDetailsHeight < 75) {
        page = pdfDoc.addPage([width, height]);
        await drawPageHeader(false);
      }
      page.drawText('PREPARED FOR', { x: margin, y, size: 8.5, font: fontBold, color: textMuted });
      y -= 17;
      for (const line of clientNameLines) {
        page.drawText(line, { x: margin, y, size: 12, font: fontBold, color: textDark });
        y -= 15;
      }
      for (const line of clientContactLines) {
        page.drawText(line, { x: margin, y, size: 9, font: fontRegular, color: textMuted });
        y -= 12;
      }
      if (q.clientEmail) {
        for (const line of clientEmailLines) {
          page.drawText(line, { x: margin, y, size: 9, font: fontRegular, color: textMuted });
          y -= 12;
        }
      }
      if (q.clientAddress) {
        for (const line of clientAddressLines) {
          page.drawText(line, { x: margin, y, size: 9, font: fontRegular, color: textMuted });
          y -= 12;
        }
      }
      if (salespersonNameLines.length || salespersonPhoneLines.length) {
        y -= 5;
        page.drawText('SALESPERSON INFORMATION', { x: margin, y, size: 8, font: fontBold, color: textMuted });
        y -= 13;
        for (const line of [...salespersonNameLines, ...salespersonPhoneLines]) {
          page.drawText(line, { x: margin, y, size: 9, font: fontRegular, color: textDark });
          y -= 12;
        }
      }
      if (projectNameLines.length || timelineLines.length) {
        y -= 5;
        page.drawText('PROJECT INFORMATION', { x: margin, y, size: 8, font: fontBold, color: textMuted });
        y -= 13;
        for (const line of [...projectNameLines, ...timelineLines]) {
          page.drawText(line, { x: margin, y, size: 9, font: fontRegular, color: textDark });
          y -= 12;
        }
      }
      y -= 10;
    } else {
      page.drawText(`Quotation #${q.quotationNumber} (continued)`, { x: margin, y, size: 10, font: fontBold, color: navy });
      y -= 24;
    }
  };
  await drawPageHeader(true);
  const drawTableHeader = () => {
    page.drawRectangle({ x: margin, y: y - 24, width: contentWidth, height: 24, color: surfaceLight, borderColor: borderGray, borderWidth: 1 });
    page.drawText('Description', { x: margin + 10, y: y - 16, size: 9, font: fontBold, color: textDark });
    page.drawText('Amount (INR)', { x: width - margin - 105, y: y - 16, size: 9, font: fontBold, color: textDark });
    y -= 24;
  };
  drawTableHeader();
  for (const point of points) {
    const lines = wrapText(point.description, contentWidth - 135, 9.5);
    const rowHeight = Math.max(28, lines.length * 13 + 14);
    if (y - rowHeight < 105) {
      page = pdfDoc.addPage([width, height]);
      await drawPageHeader(false);
      drawTableHeader();
    }
    page.drawRectangle({ x: margin, y: y - rowHeight, width: contentWidth, height: rowHeight, borderColor: borderGray, borderWidth: 1 });
    lines.forEach((line, index) => page.drawText(line, { x: margin + 10, y: y - 17 - index * 13, size: 9.5, font: fontRegular, color: textDark }));
    if (point.amount !== undefined && point.amount !== null) page.drawText(formatAmount(point.amount), { x: width - margin - 105, y: y - 17, size: 9, font: fontRegular, color: textDark });
    y -= rowHeight;
  }
  if (y < 170) {
    page = pdfDoc.addPage([width, height]);
    await drawPageHeader(false);
  }
  page.drawLine({ start: { x: margin, y: y - 12 }, end: { x: width - margin, y: y - 12 }, thickness: 1, color: borderGray });
  y -= 32;
  page.drawText('TOTAL PROJECT AMOUNT', { x: width - margin - 170, y, size: 9, font: fontBold, color: textDark });
  page.drawText(formatAmount(total), { x: width - margin - 105, y, size: 11, font: fontBold, color: brandPurple });
  y -= 44;
  page.drawText('No GST applicable. Delivery timeline begins upon formal project confirmation.', { x: margin, y, size: 8, font: fontRegular, color: textMuted });
  const signatoryLines = wrapText(company.companyName ? `For ${company.companyName}` : 'Authorized Signatory', 190, 8);
  signatoryLines.forEach((line, index) => page.drawText(line, { x: width - margin - 190, y: y + index * 10, size: 8, font: fontRegular, color: textMuted }));
  page.drawLine({ start: { x: margin, y: 43 }, end: { x: width - margin, y: 43 }, thickness: 1, color: borderGray });
  page.drawSvgPath(logoPath, { x: margin, y: 13, scale: 0.65, borderColor: brandPurple, borderWidth: 2.2 });
  page.drawText(`Thank you for your trust${company.companyName ? ` — ${company.companyName}` : ''}`, {
    x: margin + 24, y: 21, size: 8, font: fontRegular, color: textMuted,
  });
  return { bytes: await pdfDoc.save(), filename: `${q.quotationNumber}.pdf` };
}
