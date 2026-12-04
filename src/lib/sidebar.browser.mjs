// Run on each fresh desktop app with sidebars: await tab.evaluate(checkSidebars), then reload and check returned widths.
export default async function checkSidebars() {
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  const wait = async (ready) => {
    const end = performance.now() + 5000;
    while (!ready()) {
      assert(performance.now() < end, 'Sidebar initialization timed out');
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  };
  const root = document.querySelector('[data-sidebar-layout]');
  assert(root, 'The app must use the shared sidebar layout');
  const load = (file) => {
    const files = new DataTransfer();
    files.items.add(file);
    const input = root.querySelector('[data-input]');
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  if (root.matches('[data-pdf-app]')) {
    const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << >> >>'];
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((value, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${value}\nendobj\n`; });
    const start = pdf.length;
    pdf += `xref\n0 4\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
    load(new File([pdf], 'sidebar.pdf', { type: 'application/pdf' }));
    await wait(() => !root.hasAttribute('data-empty'));
  } else if (root.matches('[data-gpx-app]')) {
    load(new File(['<gpx version="1.1"><trk><name>Sidebar</name><trkseg><trkpt lat="47" lon="8"/><trkpt lat="47.01" lon="8.01"/></trkseg></trk></gpx>'], 'sidebar.gpx', { type: 'application/gpx+xml' }));
    await wait(() => !root.hasAttribute('data-empty'));
  }
  const sidebars = [...root.querySelectorAll('[data-app-sidebar]')];
  await wait(() => sidebars.every((sidebar) => sidebar.querySelector('[data-sidebar-resizer]').hasAttribute('aria-valuenow')));
  const expected = [];
  for (const sidebar of sidebars) {
    const handle = sidebar.querySelector('[data-sidebar-resizer]');
    const width = () => Math.round(sidebar.getBoundingClientRect().width);
    const key = (value) => handle.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }));
    const checkWidth = async (value) => { await wait(() => width() === value); assert(Number(handle.getAttribute('aria-valuenow')) === value, `${sidebar.id}: accessible width must match layout`); };
    handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await checkWidth(320);
    const scroll = sidebar.querySelector('.sidebar-scroll');
    const style = getComputedStyle(scroll);
    assert(style.paddingTop === '16px' && style.paddingLeft === '16px', `${sidebar.id}: shared 16px padding`);
    assert(style.gap === '24px', `${sidebar.id}: shared 24px section spacing`);
    for (const section of sidebar.querySelectorAll('.sidebar-section')) {
      if (section.getBoundingClientRect().height > 0) assert(getComputedStyle(section).gap === '12px', `${sidebar.id}: shared 12px control spacing`);
    }
    key('Home');
    await checkWidth(240);
    assert(scroll.scrollWidth <= scroll.clientWidth + 1, `${sidebar.id}: controls must fit at the minimum width`);
    key('End');
    await checkWidth(Number(handle.getAttribute('aria-valuemax')));
    handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await checkWidth(320);
    const left = sidebar.dataset.sidebarSide === 'left';
    key(left ? 'ArrowRight' : 'ArrowLeft');
    await checkWidth(336);
    key(left ? 'ArrowLeft' : 'ArrowRight');
    await checkWidth(320);
    key(left ? 'ArrowRight' : 'ArrowLeft');
    await checkWidth(336);
    const stored = JSON.parse(localStorage.getItem('tools:prefs')).paneSizes;
    assert(stored[`sidebar:${sidebar.id}`] === 336, `${sidebar.id}: width must persist`);
    expected.push({ id: sidebar.id, width: 336 });
  }
  return expected;
}
