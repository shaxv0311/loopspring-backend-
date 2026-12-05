export const DEFAULT_PAGE_SIZE = 10;
export const MAX_PAGE_SIZE = 100;

export interface PaginationQuery {
  page?: string;
  pageSize?: string;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  totalRecords: number;
  totalPages: number;
}

export function parsePaginationQuery(query: PaginationQuery = {}) {
  const hasPagination = query.page !== undefined || query.pageSize !== undefined;
  const parsedPage = query.page !== undefined ? Number(query.page) : 1;
  const parsedSize = query.pageSize !== undefined ? Number(query.pageSize) : DEFAULT_PAGE_SIZE;

  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? Math.floor(parsedPage) : 1;
  const pageSize =
    Number.isFinite(parsedSize) && parsedSize >= 1 && parsedSize <= MAX_PAGE_SIZE
      ? Math.floor(parsedSize)
      : DEFAULT_PAGE_SIZE;

  return { page, pageSize, hasPagination };
}

export function paginateArray<T>(
  records: T[],
  query: PaginationQuery = {}
): { items: T[] } & PaginationMeta {
  const { page, pageSize, hasPagination } = parsePaginationQuery(query);
  const totalRecords = records.length;
  const totalPages = Math.max(1, Math.ceil(totalRecords / pageSize));
  const safePage = Math.min(page, totalPages);

  const items = hasPagination
    ? records.slice((safePage - 1) * pageSize, safePage * pageSize)
    : records;

  return {
    items,
    page: hasPagination ? safePage : 1,
    pageSize,
    totalRecords,
    totalPages,
  };
}
