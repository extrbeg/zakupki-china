// Счёт в форме затраты: общие поля (`InvoiceHead`) и статьи (`Article`). Вместе они дают `CostDraft` каждой статьи.

import { newId } from '../../../domain/ids';
import type { Cost, Dataset, ISODate } from '../../../domain/model';
import { nextCostCode } from '../../../domain/numbering';
import type { CostDraft } from './costDraft';

type ArticleKey = 'id' | 'code' | 'targetType' | 'targetId' | 'costType' | 'amount' | 'amountRub' | 'amountSource' | 'comment';

/** id статьи постоянен с её появления в форме: повтор записи после сбоя не создаёт дублей. */
export type Article = Pick<CostDraft, Exclude<ArticleKey, 'id'>> & {
  id: string;
  /** Номер правили руками (или он уже был у затраты) — он больше не следует за привязкой (G33). */
  codeTouched: boolean;
};
export type InvoiceHead = Omit<CostDraft, ArticleKey | 'invoiceId'>;

export function splitDraft(d: CostDraft): { head: InvoiceHead; article: Article } {
  const { id, code, targetType, targetId, costType, amount, amountRub, amountSource, comment, invoiceId: _group, ...head } = d;
  return { head, article: { id: id ?? newId('cst'), code, codeTouched: Boolean(code), targetType, targetId, costType, amount, amountRub, amountSource, comment } };
}

/** Новая статья: привязка — как у предыдущей. */
export const newArticle = (prev: Article): Article =>
  ({ id: newId('cst'), codeTouched: false, targetType: prev.targetType, targetId: prev.targetId, amountSource: 'currency' });

/** Номера статей: введённые — как есть, остальные — по порядку после уже занятых (в журнале и в этом счёте). */
export function articleCodes(ds: Dataset, head: InvoiceHead, articles: Article[], today: ISODate): Map<string, string> {
  const out = new Map<string, string>();
  // свои записи не в счёт: при повторе после сбоя часть статей уже в журнале и номер у них прежний
  const own = new Set(articles.map((a) => a.id));
  const used: Cost[] = ds.costs.filter((c) => !own.has(c.id));
  const take = (a: Article, code: string) => {
    out.set(a.id, code);
    used.push({ id: a.id, code } as Cost);
  };
  // номер, стёртый руками, присвоится сам
  for (const a of articles) if (a.codeTouched && a.code?.trim()) take(a, a.code);
  for (const a of articles) {
    if (out.has(a.id) || !a.targetId) continue;
    const code = nextCostCode({ ...ds, costs: used }, { targetType: a.targetType, targetId: a.targetId, entryDate: head.entryDate ?? today, paymentDate: head.paymentDate });
    if (code) take(a, code);
  }
  return out;
}

const HEAD_KEYS = ['entryDate', 'paymentDate', 'status', 'payeeType', 'payeeId', 'payeeText', 'executor', 'invoiceNumber', 'invoiceDate', 'currency', 'rate'] as const;

/** Общие поля у статей счёта разошлись (правили в таблице руками). */
export const headDiffers = (costs: Cost[]): boolean =>
  costs.some((c) => HEAD_KEYS.some((k) => (c[k] ?? '') !== (costs[0][k] ?? '')));

/** Записи совпадают по значениям (пустое поле = его нет) — перезаписывать нечего. */
export function sameCost(a: Cost, b: Cost): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Cost>;
  return [...keys].every((k) => (a[k] ?? '') === (b[k] ?? ''));
}
