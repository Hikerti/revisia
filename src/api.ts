export async function api(path: string, options: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetch('/api/v1' + path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    });
  } catch {
    throw new Error('Нет соединения с сервером. Проверьте сеть и повторите попытку.');
  }
  let data: any;
  try {
    data = await response.json();
  } catch {
    throw Object.assign(
      new Error(`Сервер временно недоступен (${response.status}). Повторите попытку.`),
      { status: response.status },
    );
  }
  if (!response.ok)
    throw Object.assign(new Error(data.error || 'Ошибка запроса'), {
      fields: data.fields,
      status: response.status,
    });
  return data;
}
export const send = (
  path: string,
  data: any,
  method = 'POST',
  headers: Record<string, string> = {},
) => api(path, { method, headers, body: JSON.stringify(data) });
export const rub = (kopecks: number | null | undefined) =>
  kopecks == null
    ? '—'
    : new Intl.NumberFormat('ru-RU', {
        style: 'currency',
        currency: 'RUB',
        maximumFractionDigits: 2,
      }).format(kopecks / 100);
export const num = (n: number) =>
  new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 }).format(n);
export const effectiveValue = (versions: { from: string; value: number }[]) =>
  versions
    .filter((v) => Date.parse(v.from) <= Date.now())
    .sort((a, b) => Date.parse(b.from) - Date.parse(a.from))[0]?.value;
