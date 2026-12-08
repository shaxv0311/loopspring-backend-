import { eq } from 'drizzle-orm';
import { Buffer } from 'node:buffer';
import { db } from '../../db';
import { companyDetails, companyDetailsVersions } from '../../db/schema';
import { BadRequestError } from '../../utils/errors';
import { recordAuditLog } from '../audit-logs/audit.service';

const DEFAULT_DETAILS = {
  companyName: 'LoopSpring Technologies & Consultancy Pvt Ltd',
  companyEmail: 'loopspring2@gmail.com',
  companyAddress: '',
  companyPhone: '+91 7708064355',
  bankName: '',
  accountHolderName: '',
  accountNumber: '',
  ifscCode: '',
  branchName: '',
  upiQrDataUrl: null,
  upiId: null,
};

function publicCompanyDetails<T extends { branchName?: string }>(details: T) {
  const { branchName: _legacyBranchName, ...publicDetails } = details;
  return publicDetails;
}

export async function getCompanyDetails() {
  let [details] = await db.select().from(companyDetails).where(eq(companyDetails.id, 1)).limit(1);
  if (!details) {
    await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(companyDetails).where(eq(companyDetails.id, 1)).limit(1);
      if (existing) return;
      const [version] = await tx.insert(companyDetailsVersions).values({ ...DEFAULT_DETAILS, branchName: '' }).returning();
      await tx.insert(companyDetails).values({ id: 1, ...DEFAULT_DETAILS, branchName: '', versionId: version.id }).onConflictDoNothing();
    });
    [details] = await db.select().from(companyDetails).where(eq(companyDetails.id, 1)).limit(1);
  }
  return publicCompanyDetails(details ?? { id: 1, versionId: null, ...DEFAULT_DETAILS, updatedAt: null });
}

export async function getCompanyDetailsVersion(versionId: string | null | undefined) {
  if (!versionId) return { versionId: null, ...DEFAULT_DETAILS };
  const [details] = await db.select().from(companyDetailsVersions).where(eq(companyDetailsVersions.id, versionId)).limit(1);
  if (!details) return { versionId: null, ...DEFAULT_DETAILS };
  const { id, createdAt: _createdAt, ...snapshot } = details;
  return publicCompanyDetails({ ...snapshot, versionId: id });
}

export async function updateCompanyDetails(
  input: {
    companyName: string;
    companyEmail?: string;
    companyAddress: string;
    companyPhone: string;
    bankName: string;
    accountHolderName: string;
    accountNumber: string;
    ifscCode: string;
    upiQrDataUrl?: string | null;
    upiId?: string | null;
  },
  actorUserId: string
) {
  const normalized = {
    companyName: input.companyName.trim(),
    ...(input.companyEmail !== undefined ? { companyEmail: input.companyEmail.trim() } : {}),
    companyAddress: input.companyAddress.trim(),
    companyPhone: input.companyPhone.trim(),
    bankName: input.bankName.trim(),
    accountHolderName: input.accountHolderName.trim(),
    accountNumber: input.accountNumber.trim(),
    ifscCode: input.ifscCode.trim().toUpperCase(),
  };
  const missing = Object.entries(normalized).filter(([key, value]) => key !== 'companyEmail' && !value).map(([key]) => key);
  if (missing.length > 0) throw new BadRequestError('Complete all required company details', missing);
  const phoneDigits = normalized.companyPhone.replace(/\D/g, '');
  if (phoneDigits.length < 6 || phoneDigits.length > 20 || !/^[+\d().\s-]+$/.test(normalized.companyPhone)) {
    throw new BadRequestError('Enter a valid company phone number', [
      { field: 'companyPhone', message: 'Enter a valid company phone number' },
    ]);
  }

  let qrDataUrl: string | null | undefined;
  if (input.upiQrDataUrl === null || input.upiQrDataUrl === undefined) {
    qrDataUrl = input.upiQrDataUrl;
  } else {
    const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(input.upiQrDataUrl);
    if (!match) throw new BadRequestError('UPI QR must be a PNG or JPG image');
    const imageBytes = Buffer.from(match[2], 'base64');
    const validPng = match[1] === 'png' && imageBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const validJpeg = match[1] === 'jpeg' && imageBytes[0] === 0xff && imageBytes[1] === 0xd8 && imageBytes.at(-2) === 0xff && imageBytes.at(-1) === 0xd9;
    if (imageBytes.length === 0 || imageBytes.length > 2 * 1024 * 1024 || (!validPng && !validJpeg)) {
      throw new BadRequestError('UPI QR must be a valid PNG or JPG no larger than 2 MB');
    }
    qrDataUrl = input.upiQrDataUrl;
  }

  const upiId = input.upiId === undefined || input.upiId === null
    ? input.upiId
    : input.upiId.trim();
  if (upiId && !/^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/.test(upiId)) {
    throw new BadRequestError('Enter a valid UPI ID', [
      { field: 'upiId', message: 'Enter a valid UPI ID such as name@upi' },
    ]);
  }

  const updates = {
    ...normalized,
    ...(qrDataUrl !== undefined ? { upiQrDataUrl: qrDataUrl } : {}),
    ...(upiId !== undefined ? { upiId: upiId || null } : {}),
    updatedAt: new Date(),
  };
  const saved = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(companyDetails).where(eq(companyDetails.id, 1)).limit(1);
    const snapshot = {
      ...normalized,
      companyEmail: input.companyEmail !== undefined ? input.companyEmail.trim() : current?.companyEmail ?? DEFAULT_DETAILS.companyEmail,
      branchName: current?.branchName ?? '',
      upiQrDataUrl: qrDataUrl !== undefined ? qrDataUrl : current?.upiQrDataUrl ?? null,
      upiId: upiId !== undefined ? upiId || null : current?.upiId ?? null,
    };
    const [version] = await tx.insert(companyDetailsVersions).values(snapshot).returning();
    const [row] = await tx
      .insert(companyDetails)
      .values({ id: 1, ...DEFAULT_DETAILS, ...updates, versionId: version.id })
      .onConflictDoUpdate({ target: companyDetails.id, set: { ...updates, versionId: version.id } })
      .returning();
    return row;
  });

  await recordAuditLog({
    actorId: actorUserId,
    module: 'SYSTEM',
    entityType: 'company_details',
    entityId: '1',
    description: 'Updated company quotation details',
    statusLabel: 'Company Details Updated',
  });
  return publicCompanyDetails(saved);
}
