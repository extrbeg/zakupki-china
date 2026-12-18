// Печать и сохранение расчёта себестоимости: печать — окно печати браузера (на лист попадает только расчёт, costing.css @media print);
// PDF и JPEG — снимок блока расчёта в браузере (html-to-image), PDF собирается jsPDF: A4 альбомный, длинный расчёт — на несколько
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

async function snapshot(el: HTMLElement): Promise<{ url: string; width: number; height: number }> {
  const { toJpeg } = await import('html-to-image');
  // кнопки «+ / −» раскрытия строк в файл не попадают
  const filter = (node: HTMLElement) => !(node.classList?.contains('costing-toggle'));
  const url = await toJpeg(el, { quality: 0.95, backgroundColor: '#ffffff', pixelRatio: 2, cacheBust: true, filter });
  return { url, width: el.scrollWidth, height: el.scrollHeight };
}

export async function saveAsJpeg(el: HTMLElement, fileName: string): Promise<void> {
  const { url } = await snapshot(el);
  download(url, fileName);
}

export async function saveAsPdf(el: HTMLElement, fileName: string): Promise<void> {
  const [{ url, width, height }, { jsPDF }] = await Promise.all([snapshot(el), import('jspdf')]);
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const w = PAGE.w - PAGE.margin * 2;
  const pageH = PAGE.h - PAGE.margin * 2;
  const h = (height / width) * w;   // высота картинки при ширине страницы
  // длинный расчёт — та же картинка со сдвигом вверх на каждой следующей странице
  for (let top = 0, page = 0; top < h; top += pageH, page++) {
    if (page > 0) pdf.addPage();
    pdf.addImage(url, 'JPEG', PAGE.margin, PAGE.margin - top, w, h);
  }
  pdf.save(fileName);
}

export function printCosting(): void {
  window.print();
}
