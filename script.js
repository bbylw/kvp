'use strict';

const ICON_PATTERN = /^(?:fas|far|fab|fa-solid|fa-regular|fa-brands) fa-[a-z0-9-]+$/;
const FALLBACK_ICON = 'fa-solid fa-globe';
const API_ENDPOINT = '/api/links';
const MAX_TITLE_LENGTH = 60;
const MAX_URL_LENGTH = 2048;

const state = {
  sections: [],
  links: [],
  editing: false,
  mode: 'save',
  target: null,
  password: '',
  busy: false,
};

const els = {};
let toastTimer = 0;
let toastClearTimer = 0;
let activeTargetId = '';
let linksReady = false;
let totalRenderedLinks = 0;
let navLockId = '';
let navLockTimer = 0;
let refreshScrollSpy = () => {};
let updateNavOverflow = () => {};

document.addEventListener('DOMContentLoaded', init);

function init() {
  cacheElements();
  state.sections = els.sections;
  buildNavigation();
  bindEvents();
  observeSections();
  observeNavOverflow();
  els.year.textContent = String(new Date().getFullYear());
  const initialHash = decodeHashId(location.hash);
  if (findNavLink(initialHash)) {
    setActive(initialHash);
  }
  loadLinks();
}

function cacheElements() {
  els.nav = document.getElementById('category-nav');
  els.sections = Array.from(document.querySelectorAll('main > section'));
  els.status = document.getElementById('load-status');
  els.statusText = document.getElementById('status-text');
  els.retry = document.getElementById('retry');

  els.dialog = document.getElementById('edit-dialog');
  els.form = document.getElementById('link-form');
  els.dialogTitle = document.getElementById('dialog-title');
  els.dialogSummary = document.getElementById('dialog-summary');
  els.fields = document.getElementById('link-fields');
  els.password = document.getElementById('edit-password');
  els.category = document.getElementById('category');
  els.title = document.getElementById('title');
  els.url = document.getElementById('url');
  els.icon = document.getElementById('icon');
  els.formMessage = document.getElementById('form-message');
  els.deleteButton = document.getElementById('delete-link');
  els.cancelButton = document.getElementById('cancel-edit');
  els.saveButton = document.getElementById('save-link');
  els.closeButtons = Array.from(els.dialog.querySelectorAll('[data-close]'));

  els.toggle = document.getElementById('toggle-edit');
  els.toggleLabel = document.getElementById('toggle-label');
  els.toggleIcon = document.getElementById('toggle-icon');
  els.addButton = document.getElementById('add-link');
  els.toast = document.getElementById('toast');
  els.year = document.getElementById('year');
}

function buildNavigation() {
  const fragment = document.createDocumentFragment();

  for (const section of state.sections) {
    const title = getSectionTitle(section);

    const anchor = document.createElement('a');
    anchor.href = `#${section.id}`;
    anchor.textContent = title;
    anchor.dataset.target = section.id;

    const item = document.createElement('li');
    item.append(anchor);
    fragment.append(item);

    const option = document.createElement('option');
    option.value = section.id;
    option.textContent = title;
    els.category.append(option);
  }

  els.nav.append(fragment);
}

function getSectionTitle(section) {
  const heading = section.querySelector('.category-title');
  return heading ? heading.textContent.trim() : section.id;
}

function bindEvents() {
  els.form.addEventListener('submit', handleSubmit);
  els.deleteButton.addEventListener('click', handleDelete);
  els.cancelButton.addEventListener('click', closeDialog);
  els.retry.addEventListener('click', () => loadLinks());
  els.toggle.addEventListener('click', toggleEditMode);
  els.addButton.addEventListener('click', () => openDialog(null));

  for (const button of els.closeButtons) {
    button.addEventListener('click', closeDialog);
  }

  for (const field of [els.password, els.title, els.url, els.icon]) {
    field.addEventListener('input', () => {
      field.removeAttribute('aria-invalid');
      linkFormError(field, false);
      if (els.formMessage.textContent) {
        showFormMessage('');
      }
    });
  }

  els.dialog.addEventListener('cancel', (event) => {
    if (state.busy) event.preventDefault();
  });

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutsideDialog = (event) => {
      const rect = els.dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    els.dialog.addEventListener('pointerdown', (event) => {
      pressedOutside = !state.busy && isOutsideDialog(event);
    });
    els.dialog.addEventListener('pointerup', (event) => {
      if (pressedOutside && !state.busy && isOutsideDialog(event)) {
        closeDialog();
      }
      pressedOutside = false;
    });
  }

  els.nav.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-target]');
    if (!link) return;
    lockNavScroll(link.dataset.target);
    setActive(link.dataset.target);
  });

  window.addEventListener('scrollend', clearNavLock, { passive: true });
  window.addEventListener('wheel', clearNavLock, { passive: true });
  window.addEventListener('touchstart', clearNavLock, { passive: true });

  window.addEventListener('hashchange', () => resolveActiveSection());
  window.addEventListener('resize', () => {
    updateNavOverflow();
    const activeLink = els.nav.querySelector('a.active');
    if (activeLink) revealNavLink(activeLink);
  }, { passive: true });
}

function closeDialog() {
  if (!state.busy && els.dialog.open) {
    els.dialog.close();
  }
}

function lockNavScroll(targetId) {
  navLockId = targetId || '';
  clearTimeout(navLockTimer);
  if (navLockId) {
    navLockTimer = setTimeout(clearNavLock, 900);
  }
}

function clearNavLock() {
  navLockId = '';
  clearTimeout(navLockTimer);
}

async function loadLinks({ silent = false } = {}) {
  if (!silent) {
    setStatus('正在加载链接…', { loading: true });
  }
  els.retry.hidden = true;

  try {
    const response = await fetch(API_ENDPOINT, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });

    if (!response.ok) {
      throw new Error(`服务返回 ${response.status}`);
    }

    const data = await response.json();
    if (!Array.isArray(data)) {
      throw new Error('数据格式不正确');
    }

    const wasReady = linksReady;
    state.links = data;
    linksReady = true;
    clearStatus();
    renderLinks();
    resolveActiveSection({ scrollToHash: !wasReady });
  } catch (error) {
    console.error('加载链接失败:', error);
    setStatus('链接加载失败，请检查网络或稍后重试。', { isError: true });
    els.retry.hidden = false;
  }
}

function setStatus(text, { isError = false, loading = false } = {}) {
  els.statusText.textContent = text;
  els.status.classList.toggle('is-error', isError);
  els.status.classList.toggle('is-loading', loading);
  if (loading) {
    els.status.removeAttribute('role');
  } else {
    els.status.setAttribute('role', isError ? 'alert' : 'status');
  }
  els.status.hidden = false;
}

function clearStatus() {
  els.status.hidden = true;
  els.status.removeAttribute('role');
}

function renderLinks() {
  const groups = new Map(state.sections.map((section) => [section.id, []]));

  for (const link of state.links) {
    if (!link || typeof link !== 'object') continue;

    const bucket = groups.get(link.category);
    const href = safeUrl(link.url);
    if (!bucket || !href) continue;

    bucket.push({
      category: link.category,
      title: typeof link.title === 'string' ? link.title : '',
      url: typeof link.url === 'string' ? link.url : '',
      icon: typeof link.icon === 'string' ? link.icon : '',
      href,
    });
  }

  for (const section of state.sections) {
    const items = groups.get(section.id) || [];
    const grid = section.querySelector('.link-grid');
    const fragment = document.createDocumentFragment();

    for (const link of items) {
      fragment.append(createCard(link));
    }

    grid.replaceChildren(fragment);
    section.hidden = items.length === 0;

    const navItem = findNavLink(section.id)?.parentElement;
    if (navItem) navItem.hidden = items.length === 0;
  }

  totalRenderedLinks = state.sections.reduce(
    (sum, section) => sum + groups.get(section.id).length,
    0,
  );
  updateNavOverflow();
  if (totalRenderedLinks === 0) {
    updateEmptyStatus();
  }
}

function updateEmptyStatus() {
  if (!linksReady || totalRenderedLinks !== 0 || els.status.classList.contains('is-error')) {
    return;
  }
  const actionText = state.editing ? '添加链接' : '管理';
  setStatus(`还没有任何链接，点击右下角「${actionText}」添加第一条。`);
}

function createCard(link) {
  const card = document.createElement('article');
  card.className = 'link-card';

  const anchor = document.createElement('a');
  anchor.className = 'link-main';
  anchor.href = link.href;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';

  const iconWrap = document.createElement('span');
  iconWrap.className = 'link-icon';

  const icon = document.createElement('i');
  icon.className = ICON_PATTERN.test(link.icon) ? link.icon : FALLBACK_ICON;
  icon.setAttribute('aria-hidden', 'true');
  iconWrap.append(icon);

  const title = document.createElement('span');
  title.className = 'link-title';
  title.textContent = link.title;

  anchor.append(iconWrap, title);

  const actions = document.createElement('div');
  actions.className = 'card-actions';
  actions.append(
    createActionButton('fas fa-pen', `编辑 ${link.title}`, () => openDialog(link)),
    createActionButton('fas fa-trash-alt', `删除 ${link.title}`, () => openDialog(link, 'delete')),
  );

  card.append(anchor, actions);
  return card;
}

function createActionButton(iconClass, label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-btn';
  button.setAttribute('aria-label', label);
  button.title = label;

  const icon = document.createElement('i');
  icon.className = iconClass;
  icon.setAttribute('aria-hidden', 'true');
  button.append(icon);

  button.addEventListener('click', onClick);
  return button;
}

function toggleEditMode() {
  state.editing = !state.editing;
  document.body.classList.toggle('is-editing', state.editing);
  els.toggle.setAttribute('aria-pressed', String(state.editing));
  els.toggleLabel.textContent = state.editing ? '完成' : '管理';
  els.toggleIcon.className = state.editing ? 'fas fa-check' : 'fas fa-edit';
  updateEmptyStatus();

  if (!state.editing && els.dialog.open && !state.busy) {
    els.dialog.close();
  }
}

function openDialog(link = null, mode = 'save') {
  if (mode === 'delete' && !link) return;

  state.mode = mode;
  state.target = link;
  clearValidationState();

  const deleting = mode === 'delete';
  els.dialogTitle.textContent = deleting ? '删除链接' : link ? '编辑链接' : '添加链接';

  els.dialogSummary.hidden = !deleting;
  els.dialogSummary.textContent = deleting
    ? `确定要删除「${link.title}」吗？此操作不可撤销。`
    : '';

  els.fields.hidden = deleting;
  els.saveButton.hidden = deleting;
  els.deleteButton.hidden = !deleting;
  els.cancelButton.hidden = !deleting && !link;
  els.cancelButton.textContent = deleting ? '取消' : '取消编辑';

  if (!deleting) {
    els.category.value = link ? link.category : firstVisibleCategory();
    els.title.value = link ? link.title : '';
    els.url.value = link ? link.url : '';
    els.icon.value = link ? link.icon : '';
  }

  els.password.value = state.password;
  els.formMessage.textContent = '';

  if (!els.dialog.open) {
    els.dialog.showModal();
  }

  if (!state.password) {
    els.password.focus();
  } else if (deleting) {
    els.cancelButton.focus();
  } else {
    els.title.focus();
  }
}

async function handleSubmit(event) {
  event.preventDefault();

  if (state.mode !== 'save') return;

  clearValidationState();
  const password = els.password.value;
  if (!password) {
    markInvalid(els.password, '请输入编辑密码');
    return;
  }

  const link = {
    category: els.category.value,
    title: els.title.value.trim(),
    url: els.url.value.trim(),
    icon: els.icon.value.trim(),
  };

  if (!link.title) {
    markInvalid(els.title, '请填写标题');
    return;
  }

  if (link.title.length > MAX_TITLE_LENGTH) {
    markInvalid(els.title, `标题不能超过 ${MAX_TITLE_LENGTH} 个字符`);
    return;
  }

  if (!normalizeUrlInput(link.url)) {
    markInvalid(els.url, '请填写有效的网址，例如 https://example.com');
    return;
  }

  if (link.icon && !ICON_PATTERN.test(link.icon)) {
    markInvalid(els.icon, '图标类名格式不正确，例如 fas fa-globe');
    return;
  }

  const payload = { password, link };
  if (state.mode === 'save' && state.target) {
    payload.originalUrl = state.target.url;
  }

  await sendRequest('POST', payload, '链接已保存');
}

async function handleDelete() {
  clearValidationState();
  const password = els.password.value;
  if (!password) {
    markInvalid(els.password, '请输入编辑密码');
    return;
  }

  if (!state.target) return;

  await sendRequest('DELETE', { password, url: state.target.url }, '链接已删除');
}

async function sendRequest(method, payload, successMessage) {
  if (state.busy) return;

  setBusy(true);

  try {
    const response = await fetch(API_ENDPOINT, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = data.error || `请求失败（${response.status}）`;
      if (response.status === 401) {
        state.password = '';
        markInvalid(els.password, message);
        return;
      }
      throw new Error(message);
    }

    state.password = payload.password;
    els.dialog.close();
    showToast(successMessage);
    await loadLinks({ silent: true });
  } catch (error) {
    showFormMessage(error.message || '请求失败，请稍后重试');
  } finally {
    setBusy(false);
  }
}

function setBusy(busy) {
  state.busy = busy;
  els.saveButton.disabled = busy;
  els.deleteButton.disabled = busy;
  els.cancelButton.disabled = busy;
  for (const button of els.closeButtons) {
    button.disabled = busy;
  }
}

function linkFormError(field, shown) {
  const ids = (field.getAttribute('aria-describedby') || '')
    .split(/\s+/)
    .filter((id) => id && id !== 'form-message');
  if (shown) ids.push('form-message');
  if (ids.length) field.setAttribute('aria-describedby', ids.join(' '));
  else field.removeAttribute('aria-describedby');
}

function clearValidationState() {
  for (const field of [els.password, els.title, els.url, els.icon]) {
    field.removeAttribute('aria-invalid');
    linkFormError(field, false);
  }
}

function markInvalid(field, message) {
  field.setAttribute('aria-invalid', 'true');
  linkFormError(field, true);
  showFormMessage(message);
  field.focus();
}

function showFormMessage(message) {
  els.formMessage.textContent = message;
}

function showToast(message) {
  clearTimeout(toastTimer);
  clearTimeout(toastClearTimer);
  els.toast.textContent = message;
  els.toast.classList.add('show');

  toastTimer = setTimeout(() => {
    els.toast.classList.remove('show');
    toastClearTimer = setTimeout(() => {
      if (!els.toast.classList.contains('show')) {
        els.toast.textContent = '';
      }
    }, 250);
  }, 2800);
}

function observeNavOverflow() {
  const supportsScrollTimeline =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('animation-timeline', 'scroll()');
  if (supportsScrollTimeline) return;

  let ticking = false;
  const update = () => {
    ticking = false;
    const offset = Math.abs(els.nav.scrollLeft || 0);
    const maxScroll = els.nav.scrollWidth - els.nav.clientWidth;
    const hasOverflow = maxScroll > 1;
    els.nav.classList.toggle('more-start', hasOverflow && offset > 1);
    els.nav.classList.toggle('more-end', hasOverflow && offset < maxScroll - 1);
  };

  updateNavOverflow = update;
  els.nav.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(update);
  }, { passive: true });
  update();
}

function firstVisibleCategory() {
  const section = state.sections.find((item) => !item.hidden);
  return (section || state.sections[0]).id;
}

function observeSections() {
  let ticking = false;

  const update = () => {
    ticking = false;

    const visibleSections = state.sections.filter((section) => !section.hidden);
    if (!visibleSections.length) {
      setActive('');
      return;
    }

    if (navLockId) {
      const lockedLink = findNavLink(navLockId);
      if (lockedLink && !lockedLink.parentElement.hidden) {
        setActive(navLockId);
        return;
      }
      clearNavLock();
    }

    const marker = window.scrollY + 96;
    let activeId = visibleSections[0].id;

    for (const section of visibleSections) {
      const top = section.getBoundingClientRect().top + window.scrollY;
      if (top <= marker) activeId = section.id;
      else break;
    }

    const docHeight = document.documentElement.scrollHeight;
    const scrollable = docHeight > window.innerHeight + 2;
    const atBottom =
      scrollable && window.scrollY > 0 && window.innerHeight + window.scrollY >= docHeight - 2;

    if (atBottom) {
      activeId = visibleSections[visibleSections.length - 1].id;
    }

    setActive(activeId);
  };

  refreshScrollSpy = update;

  const requestUpdate = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(update);
  };

  window.addEventListener('scroll', requestUpdate, { passive: true });
  window.addEventListener('resize', requestUpdate, { passive: true });
  update();
}

function setActive(id) {
  let activeLink = null;

  for (const link of els.nav.querySelectorAll('a[data-target]')) {
    const active = Boolean(id) && link.dataset.target === id && !link.parentElement.hidden;
    link.classList.toggle('active', active);
    if (active) {
      link.setAttribute('aria-current', 'true');
      activeLink = link;
    } else {
      link.removeAttribute('aria-current');
    }
  }

  if (activeLink && id !== activeTargetId) {
    revealNavLink(activeLink);
  }

  activeTargetId = activeLink ? id : '';
}

function revealNavLink(link) {
  if (!linksReady || els.nav.scrollWidth <= els.nav.clientWidth) return;

  const linkRect = link.getBoundingClientRect();
  const navRect = els.nav.getBoundingClientRect();
  const offset =
    (linkRect.left + linkRect.right) / 2 - (navRect.left + navRect.right) / 2;

  if (Math.abs(offset) < 1) return;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  els.nav.scrollBy({ left: offset, behavior: reduceMotion ? 'auto' : 'smooth' });
}

function findNavLink(id) {
  if (!id) return null;
  for (const link of els.nav.querySelectorAll('a[data-target]')) {
    if (link.dataset.target === id) return link;
  }
  return null;
}

function decodeHashId(rawHash) {
  const raw = typeof rawHash === 'string' && rawHash.startsWith('#') ? rawHash.slice(1) : '';
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function resolveActiveSection({ scrollToHash = false } = {}) {
  const hash = decodeHashId(location.hash);
  const hashLink = findNavLink(hash);
  if (hashLink && !hashLink.parentElement.hidden) {
    if (scrollToHash) {
      document.getElementById(hash)?.scrollIntoView({ behavior: 'auto' });
    }
    lockNavScroll(hash);
    setActive(hash);
    return;
  }

  refreshScrollSpy();
}

function isValidHostname(hostname) {
  if (!hostname) return false;
  if (hostname === 'localhost') return true;
  if (hostname.startsWith('[') && hostname.endsWith(']')) return true;
  const labels = hostname.replace(/\.$/, '').split('.');
  return labels.length >= 2 && labels.every(Boolean);
}

function normalizeUrlInput(value) {
  if (typeof value !== 'string') return null;

  let raw = value.trim();
  if (!raw || raw.length > MAX_URL_LENGTH || raw.startsWith('//')) return null;

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    if (/^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i.test(raw)) {
      return null;
    }
    raw = `https://${raw}`;
  }

  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    if (!isValidHostname(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function safeUrl(value) {
  if (typeof value !== 'string') return null;

  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}
