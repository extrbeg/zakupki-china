// Печать и сохранение расчёта себестоимости: печать — окно печати браузера (на лист попадает только расчёт, costing.css @media print);
// PDF и JPEG — снимок развёрнутого листа расчёта (html-to-image), одинаковый с любого устройства; PDF собирается jsPDF: A4 альбомный, длинный расчёт — на несколько
// страниц. Библиотеки подгружаются только при сохранении; файл никуда не отправляется — сразу скачивается.

const PAGE = { w: 297, h: 210, margin: 8 };   // мм, A4 альбомный

/** Имя файла: «Себестоимость_З-2026-001_З-2026-002_2026-12-18.pdf»; лишние символы — на «-». */
export function exportFileName(orderRefs: string[], date: string, ext: 'pdf' | 'jpg'): string {
  const refs = orderRefs.length > 4 ? [...orderRefs.slice(0, 4), `и ещё ${orderRefs.length - 4}`] : orderRefs;
  const base = ['Себестоимость', ...refs, date].join('_').replace(/[\\/:*?"<>|\s]+/g, '-');
  return `${base}.${ext}`;
}

function download(url: string, fileName: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const MAX_PIXELS = 16_000_000;   // Safari на iPhone не рисует холст больше ~16,7 млн точек — файл вышел бы пустым

/** Чёткость JPEG: вдвое плотнее экрана, у очень длинного расчёта — меньше, чтобы холст поместился в предел телефона. */
export function snapshotRatio(width: number, height: number): number {
  return Math.min(2, Math.sqrt(MAX_PIXELS / Math.max(1, width * height)));
}

/**
 * Где резать длинный расчёт на страницы: начало и конец каждой. Режется перед позицией (`rows`), чтобы её табличка затрат не
 * отрывалась; позиция выше страницы — между строками (`lines`); нет и их — ровно по высоте страницы.
 */
export function pageSlices(total: number, pageH: number, rows: number[], lines: number[] = []): [number, number][] {
  const out: [number, number][] = [];
  let top = 0;
  while (total - top > pageH + 1) {
    const last = (at: number[], from: number) => Math.max(...at.filter((y) => y > from && y <= top + pageH), -1);
    let cut = last(rows, top + pageH * 0.3);
    if (cut < 0) cut = last(lines, top + pageH * 0.3);
    if (cut < 0) cut = top + pageH;
    out.push([top, cut]);
    top = cut;
  }
  out.push([top, total]);
  return out;
}

/** Размер листа; широкая таблица (большие суммы, сравнение многих заказов) раздвигает лист, а не обрезается. */
function fitSheet(el: HTMLElement): { width: number; height: number } {
  if (el.scrollWidth > el.clientWidth) el.style.width = `${el.scrollWidth + 16}px`;
  return { width: el.offsetWidth, height: el.offsetHeight };
}

// кнопки «+ / −» раскрытия строк в файл не попадают
const OPTIONS = { backgroundColor: '#ffffff', cacheBust: true, filter: (n: HTMLElement) => !n.classList?.contains('costing-toggle') };

export async function saveAsJpeg(el: HTMLElement, fileName: string): Promise<void> {
  const { toJpeg } = await import('html-to-image');
  const { width, height } = fitSheet(el);
  download(await toJpeg(el, { ...OPTIONS, quality: 0.95, pixelRatio: snapshotRatio(width, height) }), fileName);
}

export async function saveAsPdf(el: HTMLElement, fileName: string): Promise<void> {
  const [{ toSvg }, { jsPDF }] = await Promise.all([import('html-to-image'), import('jspdf')]);
  const { width, height } = fitSheet(el);
  const w = PAGE.w - PAGE.margin * 2;
  const mm = w / width;               // миллиметров в точке листа
  const start = el.getBoundingClientRect().top;
  const tops = (selector: string) => [...el.querySelectorAll(selector)].map((n) => n.getBoundingClientRect().top - start);
  const slices = pageSlices(height, (PAGE.h - PAGE.margin * 2) / mm, tops('[data-break]'), tops('tr'));

  // снимок векторный, каждая страница рисуется на своём холсте — чёткость не зависит от длины расчёта
  const image = new Image();
  image.src = await toSvg(el, OPTIONS);
  await image.decode();
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  slices.forEach(([top, bottom], page) => {
    const canvas = document.createElement('canvas');
    canvas.width = width * 2;
    canvas.height = Math.max(1, Math.round((bottom - top) * 2));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Браузер не смог подготовить страницу PDF');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, -Math.round(top * 2), width * 2, height * 2);
    if (page > 0) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', PAGE.margin, PAGE.margin, w, (bottom - top) * mm);
  });
  pdf.save(fileName);
}

export function printCosting(): void {
  window.print();
}
