/** Вкладка нижнего меню активна: главная — только на «/», остальные — на своём разделе и его подстраницах */
export function isTabActive(tab: string, pathname: string): boolean {
  if (tab === '/') return pathname === '/';
  return pathname === tab || pathname.startsWith(`${tab}/`);
}

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'tel', 'number', 'password', 'url', '']);

/** Элемент открывает экранную клавиатуру: поле ввода текста, textarea, редактируемый блок */
export function isTypingTarget(el: EventTarget | Element | null): boolean {
  if (!el || typeof (el as Element).tagName !== 'string') return false;
  const node = el as HTMLElement;
  const tag = node.tagName.toLowerCase();
  if (tag === 'textarea') return true;
  if (tag === 'input') return TEXT_INPUT_TYPES.has(((node as HTMLInputElement).getAttribute('type') ?? '').toLowerCase());
  return node.isContentEditable === true;
}
