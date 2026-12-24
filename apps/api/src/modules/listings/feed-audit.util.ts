type Snapshot = { price?: unknown; status?: unknown; isPublished?: unknown } | null | undefined;

/**
 * Что записать в журнал о квартире, которую обновила синхронизация фидов.
 *
 * Раньше каждый прогон (4 раза в сутки, ~18 тысяч квартир) сохранял полную карточку «до» и «после»,
 * даже если ничего не поменялось: ~74 тысячи записей в день, 11 ГБ за полтора месяца.
 * Теперь — только цена, статус и публикация и только когда они изменились. null — писать нечего.
 */
export function feedAuditEntry(before: Snapshot, after: Snapshot) {
  const pick = (s: Snapshot) => ({
    price: s?.price == null ? null : Number(String(s.price)),
    status: s?.status == null ? null : String(s.status),
    isPublished: s?.isPublished == null ? null : Boolean(s.isPublished),
  });
  const oldData = pick(before);
  const newData = pick(after);
  const changed =
    oldData.price !== newData.price || oldData.status !== newData.status || oldData.isPublished !== newData.isPublished;
  return changed ? { oldData: { ...oldData, source: 'feed' }, newData: { ...newData, source: 'feed' } } : null;
}
