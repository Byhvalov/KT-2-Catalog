const el = selector => document.querySelector(selector);
const filters = el('#filters');
const form = el('#add');
const details = el('#details');
const list = el('#products');
const message = el('#status');
const more = el('#more');
const retry = el('#retry');
const api = 'https://dummyjson.com/products';

function read(key) {
  try {
    const records = JSON.parse(localStorage.getItem('shelf.' + key));
    return Array.isArray(records) ? records : [];
  } catch {
    return [];
  }
}

function save(key, records) {
  try {
    localStorage.setItem('shelf.' + key, JSON.stringify(records));
  } catch {
    el('#add-status').textContent = 'Хранилище браузера недоступно';
  }
}

let added = read('added');
let favorites = read('favorites');
let fetched = [];
let mode = { path: '?limit=10&skip=0', matches: () => true, paged: true };
let total = 0;
let pending = null;
let repeat = null;
let modalRequest = null;
let ready = false;

async function request(path, options) {
  const response = await fetch(api + path, options);
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

function element(tag, value) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  return node;
}

function showCategories(categories) {
  for (const select of [filters.elements.category, form.elements.category]) {
    select.replaceChildren(select.options[0]);
    for (const category of categories) {
      select.add(new Option(category, category));
    }
  }
}

function currentCards() {
  const onlyFavorites = el('#favorites').checked;
  const pool = onlyFavorites ? favorites.filter(mode.matches) : [...added.filter(mode.matches), ...fetched];
  const [sortBy, order] = filters.elements.order.value.split(':');
  if (!sortBy) return pool;
  return [...pool].sort((a, b) => {
    if (a[sortBy] == null) return b[sortBy] == null ? 0 : 1;
    if (b[sortBy] == null) return -1;
    return (a[sortBy] - b[sortBy]) * Number(order);
  });
}

function makeCard(product) {
  const card = element('article');
  card.className = 'item';
  card.dataset.id = product.id;
  card.tabIndex = 0;
  if (product.thumbnail) {
    const image = element('img');
    image.src = product.thumbnail;
    image.alt = '';
    card.append(image);
  }
  const favorite = element('button');
  favorite.className = 'favorite';
  const selected = favorites.some(item => item.id === product.id);
  favorite.setAttribute('aria-pressed', selected);
  favorite.textContent = selected ? 'В избранном' : 'В избранное';
  card.append(element('h2', product.title), element('p', product.category),
    element('p', `$${product.price} · ★ ${product.rating ?? '—'}`), favorite);
  return card;
}

function render() {
  const items = currentCards();
  list.replaceChildren(...items.map(makeCard));
  more.hidden = !mode.paged || fetched.length >= total || el('#favorites').checked;
  more.disabled = Boolean(pending);
  if (!pending && !repeat) message.textContent = items.length ? `Показано товаров: ${items.length}` : 'Ничего не найдено';
}

async function load(path, append = false, initial = false) {
  pending?.abort();
  const run = new AbortController();
  pending = run;
  repeat = null;
  retry.hidden = true;
  more.disabled = true;
  message.textContent = 'Загрузка…';
  try {
    const options = { signal: run.signal };
    const [page, categories] = await Promise.all([request(path, options), initial ? request('/category-list', options) : null]);
    if (pending !== run) return;
    if (categories) showCategories(categories);
    fetched = append ? [...fetched, ...page.products] : page.products;
    total = page.total;
    ready = true;
  } catch (error) {
    if (pending !== run) return;
    repeat = () => load(path, append, initial);
    message.textContent = 'Не удалось загрузить каталог. ' + error.message;
    retry.hidden = false;
  } finally {
    if (pending === run) {
      pending = null;
      render();
    }
  }
}

function switchMode(path, matches, paged = false) {
  mode = { path, matches, paged };
  fetched = [];
  total = 0;
  load(path, false, !ready);
  render();
}

function reset() {
  for (const field of ['query', 'category', 'order']) filters.elements[field].value = '';
  el('#favorites').checked = false;
  switchMode('?limit=10&skip=0', () => true, true);
}

filters.addEventListener('submit', event => {
  event.preventDefault();
  const title = filters.elements.query.value.trim();
  if (!title) return reset();
  filters.elements.category.value = '';
  switchMode('/search?q=' + encodeURIComponent(title), item => item.title.toLowerCase().includes(title.toLowerCase()));
});
filters.elements.query.addEventListener('input', () => { filters.elements.category.value = ''; });
filters.elements.category.addEventListener('change', event => {
  filters.elements.query.value = '';
  const category = event.target.value;
  if (category) switchMode('/category/' + encodeURIComponent(category), item => item.category === category);
  else switchMode('?limit=10&skip=0', () => true, true);
});
filters.elements.order.addEventListener('change', render);
el('#favorites').addEventListener('change', render);
el('#reset').addEventListener('click', reset);
more.addEventListener('click', () => load(`?limit=10&skip=${fetched.length}`, true));
retry.addEventListener('click', () => repeat?.());

function toggleFavorite(product) {
  favorites = favorites.some(item => item.id === product.id)
    ? favorites.filter(item => item.id !== product.id) : [...favorites, product];
  save('favorites', favorites);
  render();
}

async function openProduct(product) {
  modalRequest?.abort();
  const controller = new AbortController();
  modalRequest = controller;
  const info = el('#product-info');
  el('#product-name').textContent = product.title;
  info.textContent = 'Загрузка…';
  if (!details.open) details.showModal();
  try {
    const data = product.local ? product : await request('/' + product.id, { signal: controller.signal });
    if (controller.signal.aborted) return;
    info.replaceChildren(element('p', data.description), element('p', 'Бренд: ' + (data.brand || '—')),
      element('p', 'Остаток: ' + (data.stock ?? '—')), element('p', `Цена: $${data.price} · Рейтинг: ${data.rating ?? '—'}`));
  } catch {
    if (controller.signal.aborted) return;
    const again = element('button', 'Повторить');
    again.addEventListener('click', () => openProduct(product), { once: true });
    info.replaceChildren(element('p', 'Не удалось загрузить товар'), again);
  }
}

function cardAction(event) {
  const card = event.target.closest('[data-id]');
  if (!card) return;
  const product = currentCards().find(item => String(item.id) === card.dataset.id);
  if (!product) return;
  if (event.target.closest('.favorite')) toggleFavorite(product);
  else openProduct(product);
}

list.addEventListener('click', cardAction);
list.addEventListener('keydown', event => {
  if (event.target.matches('[data-id]') && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    cardAction(event);
  }
});
el('#close').addEventListener('click', () => details.close());
details.addEventListener('click', event => { if (event.target === details) details.close(); });
details.addEventListener('close', () => modalRequest?.abort());

function collectProduct() {
  const values = Object.fromEntries(new FormData(form));
  const product = {
    title: values.title.trim(), description: values.description.trim(),
    price: Number(values.price), category: values.category,
  };
  const errors = {
    title: product.title.length >= 3 ? '' : 'Введите как минимум 3 символа',
    price: Number.isFinite(product.price) && product.price > 0 ? '' : 'Цена должна быть больше нуля',
    category: product.category ? '' : 'Выберите категорию',
    description: product.description.length >= 10 ? '' : 'Введите как минимум 10 символов',
  };
  for (const [field, text] of Object.entries(errors)) {
    el('#error-' + field).textContent = text;
    form.elements[field].setAttribute('aria-invalid', Boolean(text));
  }
  return Object.values(errors).some(Boolean) ? null : product;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  if (button.disabled) return;
  const status = el('#add-status');
  status.textContent = '';
  const product = collectProduct();
  if (!product) return;
  button.disabled = true;
  status.textContent = 'Загрузка…';
  try {
    const saved = await request('/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(product) });
    added.unshift({ ...product, ...saved, id: 'local-' + crypto.randomUUID(), local: true });
    status.textContent = 'Товар добавлен';
    save('added', added);
    form.reset();
    if (!mode.paged || el('#favorites').checked) reset();
    else {
      filters.elements.order.value = '';
      render();
    }
  } catch (error) {
    status.textContent = 'Не удалось добавить товар. Повторите отправку. ' + error.message;
  } finally {
    button.disabled = false;
  }
});

load(mode.path, false, true);
