export declare function sortOrdersNewestFirst<T extends {
  id?: string;
  dataPedido?: string;
  criadoEm?: string | Date | { toDate?: () => Date; toMillis?: () => number };
}>(orders: T[]): T[];
