// 브링고 딜러몰 관리자 페이지
const A = { user: null, me: null, orders: [], dealers: [], products: [], variants: [], settings: {}, notices: [], inquiries: [], coupons: [], brands: [], bf: '', editCoupon: null, editNotice: null, inqF: 'open', f: { st: 'all', q: '', from: '', to: '' }, open: new Set(), dirty: {} };
const CARRIERS = ['CJ대한통운', '롯데택배', '한진택배', '우체국택배', '로젠택배', '경동택배', '직접배송'];

// ---------------------------------------------------------------- 데이터
const api = DEMO ? demoAdminApi() : {
  async user() { const { data } = await sb.auth.getSession(); return data.session?.user || null; },
  async signIn(email, password) { const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error; },
  async signOut() { await sb.auth.signOut(); },
  async me(uid) { const { data, error } = await sb.from('dealers').select('*').eq('id', uid).maybeSingle(); if (error) throw error; return data; },
  async load() {
    const [o, d, p, v, s] = await Promise.all([
      sb.from('orders').select('*, order_items(*), dealers(company,branch,manager_name,phone,email)').order('created_at', { ascending: false }),
      sb.from('dealers').select('*').order('created_at', { ascending: false }),
      sb.from('products').select('*').order('sort'),
      sb.from('variants').select('*').order('product_id').order('sort'),
      sb.from('shop_settings').select('*').eq('id', 1).maybeSingle(),
    ]);
    for (const r of [o, d, p, v, s]) if (r.error) throw r.error;
    const [n, q, c] = await Promise.all([
      sb.from('notices').select('*').order('pinned', { ascending: false }).order('created_at', { ascending: false }),
      sb.from('inquiries').select('*, dealers(company,branch,manager_name,phone,email), orders(order_no)').order('created_at', { ascending: false }),
      sb.from('coupons').select('*, coupon_grants(dealer_id)').order('created_at', { ascending: false }),
    ]);
    return { orders: o.data, dealers: d.data, products: p.data, variants: v.data, settings: s.data || {}, notices: n.error ? [] : n.data, inquiries: q.error ? [] : q.data, coupons: c.error ? [] : c.data };
  },
  // 브랜드 (SQL 55)
  async brands() { const { data, error } = await sb.from('brands').select('*').order('sort'); return error ? [] : data || []; },
  async updBrand(name, patch) { const { error } = await sb.from('brands').update(patch).eq('name', name); if (error) throw error; },
  async saveNotice(id, patch) {
    const q = id ? sb.from('notices').update(patch).eq('id', id) : sb.from('notices').insert(patch);
    const { error } = await q; if (error) throw error;
  },
  async delNotice(id) { const { error } = await sb.from('notices').delete().eq('id', id); if (error) throw error; },
  // 공동구매 신청 (SQL 60)
  async preorders() { const { data, error } = await sb.from('preorder_requests').select('*').order('created_at', { ascending: false }); return error ? [] : data || []; },
  async updPreorders(ids, status) { const { error } = await sb.from('preorder_requests').update({ status }).in('id', ids); if (error) throw error; },
  async updInquiry(id, patch) { const { error } = await sb.from('inquiries').update(patch).eq('id', id); if (error) throw error; },
  // 카드 결제 취소(환불) — Edge Function 'toss-cancel'
  async cancelCard(id, reason) {
    const { error } = await sb.functions.invoke('toss-cancel', { body: { orderId: id, reason } });
    if (error) { let m = error.message; try { m = (await error.context.json()).message || m; } catch (e) {} throw new Error(m); }
  },
  async updOrder(id, patch) { const { error } = await sb.from('orders').update(patch).eq('id', id); if (error) throw error; },
  async updVariant(id, patch) { const { error } = await sb.from('variants').update(patch).eq('id', id); if (error) throw error; },
  async updProduct(id, patch) { const { error } = await sb.from('products').update(patch).eq('id', id); if (error) throw error; },
  async updDealer(id, patch) { const { error } = await sb.from('dealers').update(patch).eq('id', id); if (error) throw error; },
  async delDealer(id) { const { error } = await sb.rpc('admin_delete_dealer', { p_dealer_id: id }); if (error) throw error; },
  async saveCoupon(id, patch, grants) {
    let cid = id;
    if (id) { const { error } = await sb.from('coupons').update(patch).eq('id', id); if (error) throw error; }
    else { const { data, error } = await sb.from('coupons').insert(patch).select('id').single(); if (error) throw error; cid = data.id; }
    if (grants) {
      const { error: e1 } = await sb.from('coupon_grants').delete().eq('coupon_id', cid); if (e1) throw e1;
      if (grants.length) { const { error: e2 } = await sb.from('coupon_grants').insert(grants.map(d => ({ coupon_id: cid, dealer_id: d }))); if (e2) throw e2; }
    }
  },
  async delCoupon(id) { const { error } = await sb.from('coupons').delete().eq('id', id); if (error) throw error; },
  // 포인트
  async points() { const { data, error } = await sb.from('point_ledger').select('*').order('created_at', { ascending: false }).limit(2000); if (error) throw error; return data || []; },
  async addPoints(rows) { const { error } = await sb.from('point_ledger').insert(rows); if (error) throw error; },
  async resyncSheets() { const { data, error } = await sb.rpc('admin_resync_sheets'); if (error) throw error; return data; },
  async updSettings(patch) { const { error } = await sb.from('shop_settings').update(patch).eq('id', 1); if (error) throw error; },
  // 메인 배너
  async banners() { const { data, error } = await sb.from('banners').select('*').order('sort').order('id'); if (error) throw error; return data || []; },
  async uploadBanner(file) {
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase(), path = `b_${Date.now()}.${ext}`;
    const { error } = await sb.storage.from('banners').upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    return sb.storage.from('banners').getPublicUrl(path).data.publicUrl;
  },
  async saveBanner(id, patch) { const q = id ? sb.from('banners').update(patch).eq('id', id) : sb.from('banners').insert(patch); const { error } = await q; if (error) throw error; },
  async delBanner(b) {
    const { error } = await sb.from('banners').delete().eq('id', b.id); if (error) throw error;
    const files = [b.image_url, b.image_mobile_url].map(u => String(u || '').match(/\/banners\/([^/?]+)$/)?.[1]).filter(Boolean);
    if (files.length) await sb.storage.from('banners').remove(files);
  },
  // 딜러 활동: 장바구니 전체 + 최근 30일 상품 조회
  async activity() {
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const [c, v, q] = await Promise.all([
      sb.from('carts').select('*'),
      sb.from('product_views').select('dealer_id,product_id,viewed_at').gte('viewed_at', since).order('viewed_at', { ascending: false }).limit(20000),
      sb.from('restock_requests').select('*').order('created_at', { ascending: false }),
    ]);
    for (const r of [c, v]) if (r.error) throw r.error;
    return { carts: c.data || [], views: v.data || [], restock: q.error ? [] : q.data || [] };
  },
  // 입고 알림 메일 발송 (아직 안내하지 않은 신청자에게) → 보낸 수
  async notifyRestock(pid) { const { data, error } = await sb.rpc('admin_notify_restock', { p_product_id: pid }); if (error) throw error; return data; },
};

function demoAdminApi() {
  const me = { id: 'demo', email: 'admin@demo', company: '브링고', is_admin: true, status: 'approved' };
  const dealers = [
    { id: 'demo', email: 'demo@dealer.kr', company: '지커 파트너스', branch: '강남점', manager_name: '김딜러', phone: '010-1234-5678', biz_no: '123-45-67890', address: '서울 강남구 테헤란로 000', status: 'approved', created_at: '2026-09-20T10:00:00Z' },
    { id: 'd2', email: 'sales@zkmotors.kr', company: 'ZK모터스', branch: '분당지점', manager_name: '이지점', phone: '010-2222-3333', biz_no: null, address: '경기 성남시 분당구 000', status: 'pending', created_at: '2026-09-29T02:00:00Z' },
  ];
  let data = null;
  return {
    async user() { return { id: 'demo' }; },
    async signIn() {}, async signOut() {},
    async me() { return me; },
    async load() {
      if (!data) {
        const products = await (await fetch('demo_products.json', { cache: 'no-store' })).json();
        const variants = await (await fetch('demo_variants.json', { cache: 'no-store' })).json();
        const orders = (store('zk_demo_orders') || []).map(o => ({ ...o, dealers: dealers[0] }));
        data = { coupons: [{ id: 1, name: '첫 구매 10% 할인', code: 'WELCOME10', kind: 'percent', value: 10, max_discount: 30000, min_order: 50000, target: 'all', once_per_dealer: true, first_order_only: true, starts_at: null, ends_at: null, active: true, created_at: new Date().toISOString(), coupon_grants: [] }], inquiries: (store('zk_demo_inq') || []).map(q => ({ ...q, dealers: dealers[0] })), notices: [{ id: 1, title: '10월 9일 한글날 휴무 안내', body: '10/8(수) 오후 2시 입금 확인분까지 당일 출고됩니다.', pinned: true, active: true, created_at: new Date().toISOString() }], orders, dealers, products, variants, settings: { bank_name: '○○은행', bank_account: '000-000000-00-000', bank_holder: '브링고', pay_deadline_days: 3, same_day_cutoff: '15:00', shipping_fee: 3000, free_shipping_over: 100000, notice: '주문 후 3일 이내 입금해 주세요.', qty_discounts: [{ min: 30, rate: 5 }, { min: 50, rate: 10 }], biz_name: '브링고', biz_email: 'bringgoglobal@gmail.com', ship_info: '출고: 입금 확인 후 1~2영업일 이내' } };
      }
      return data;
    },
    async cancelCard(id, reason) { const o = data.orders.find(x => x.id === id); Object.assign(o, { status: 'cancelled', cancel_reason: reason, cancelled_at: new Date().toISOString(), pay_info: { ...(o.pay_info || {}), cancelledAt: new Date().toISOString() } }); },
    async updOrder(id, patch) { const o = data.orders.find(x => x.id === id); if (patch.status && patch.status !== o.status) { const t = new Date().toISOString(); ({ paid: () => o.paid_at = t, shipped: () => o.shipped_at = t, delivered: () => o.delivered_at = t, cancelled: () => o.cancelled_at = t })[patch.status]?.(); } Object.assign(o, patch); },
    async updVariant(id, patch) { Object.assign(data.variants.find(x => x.id === id), patch); },
    async brands() { return (A._demoBrands = A._demoBrands || await fetch('demo_brands.json').then(r => r.ok ? r.json() : []).catch(() => [])); },
    async updBrand(name, patch) { Object.assign(A._demoBrands.find(b => b.name === name), patch); },
    async updProduct(id, patch) { Object.assign(data.products.find(x => x.id === id), patch); },
    async updDealer(id, patch) { Object.assign(data.dealers.find(x => x.id === id), patch); },
    async saveCoupon(id, patch, grants) {
      let c = id && data.coupons.find(x => x.id === id);
      if (c) Object.assign(c, patch); else { c = { id: Date.now(), created_at: new Date().toISOString(), coupon_grants: [], ...patch }; data.coupons.unshift(c); }
      if (grants) c.coupon_grants = grants.map(d => ({ dealer_id: d }));
    },
    async delCoupon(id) { data.coupons = data.coupons.filter(x => x.id !== id); },
    async points() { return store('zk_demo_adm_points') || []; },
    async addPoints(rows) { const l = store('zk_demo_adm_points') || []; rows.forEach((r, i) => l.unshift({ id: Date.now() + i, created_at: new Date().toISOString(), ...r })); store('zk_demo_adm_points', l); },
    async delDealer(id) {
      if (data.orders.some(o => o.dealer_id === id || (id === 'demo' && o.dealers))) throw new Error('주문 내역이 있는 딜러는 삭제할 수 없습니다. 거래 기록 보관을 위해 [이용 중지]로 처리해 주세요.');
      data.dealers = data.dealers.filter(x => x.id !== id);
    },
    async updSettings(patch) { Object.assign(data.settings, patch); },
    async resyncSheets() { return { orders: data.orders.length, dealers: data.dealers.filter(d => !d.is_admin).length, inquiries: data.inquiries.length }; },
    async banners() { return (store('zk_demo_banners') || []).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)); },
    async uploadBanner(file) { return await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(file); }); },
    async saveBanner(id, patch) { const l = store('zk_demo_banners') || []; if (id) Object.assign(l.find(x => x.id === id), patch); else l.push({ id: Date.now(), active: true, sort: l.length, ...patch }); store('zk_demo_banners', l); },
    async delBanner(b) { store('zk_demo_banners', (store('zk_demo_banners') || []).filter(x => x.id !== b.id)); },
    async activity() {
      const c = store('zk_demo_cartsrv');
      return { carts: c ? [{ dealer_id: 'demo', ...c }] : [], views: store('zk_demo_views') || [], restock: store('zk_demo_restock') || [] };
    },
    async notifyRestock(pid) { const l = store('zk_demo_restock') || []; let n = 0; l.forEach(r => { if (r.product_id === pid && !r.notified_at) { r.notified_at = new Date().toISOString(); n++; } }); store('zk_demo_restock', l); return n; },
    async saveNotice(id, patch) {
      if (id) Object.assign(data.notices.find(x => x.id === id), patch);
      else data.notices.unshift({ id: Date.now(), active: true, created_at: new Date().toISOString(), ...patch });
    },
    async delNotice(id) { data.notices = data.notices.filter(x => x.id !== id); },
    async preorders() { return store('zk_demo_pre') || []; },
    async updPreorders(ids, status) { const l = store('zk_demo_pre') || []; l.forEach(r => { if (ids.includes(r.id)) r.status = status; }); store('zk_demo_pre', l); },
    async updInquiry(id, patch) { const q = data.inquiries.find(x => x.id === id); Object.assign(q, patch); if (patch.answer) { q.status = 'answered'; q.answered_at = new Date().toISOString(); } },
  };
}

async function reload() {
  const [d, b, pre] = await Promise.all([api.load(), api.brands(), api.preorders()]);
  Object.assign(A, d, { brands: b, pre });
  A.products.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  renderNav();
}

// ---------------------------------------------------------------- 공통
const app = () => $('#app');
const dealerName = d => d ? esc(d.company) + (d.branch ? ` <span class="mut">${esc(d.branch)}</span>` : '') : '<span class="mut">(삭제된 딜러)</span>';

function renderNav() {
  const r = location.hash || '#/orders';
  const on = h => r.startsWith(h) ? 'on' : '';
  const nPay = A.orders.filter(o => o.status === 'pending_payment').length;
  const nDealer = A.dealers.filter(d => d.status === 'pending').length;
  $('#nav').innerHTML = `
    <a href="#/orders" class="${on('#/orders')}">주문${nPay ? `<span class="pill">${nPay}</span>` : ''}</a>
    <a href="#/groupbuy" class="${on('#/groupbuy')}">공동구매${(A.pre || []).some(r => r.status === 'requested') ? `<span class="pill">${A.pre.filter(r => r.status === 'requested').length}</span>` : ''}</a>
    <a href="#/stock" class="${on('#/stock')}">재고·가격</a>
    <a href="#/dealers" class="${on('#/dealers')}">딜러${nDealer ? `<span class="pill">${nDealer}</span>` : ''}</a>
    <a href="#/activity" class="${on('#/activity')}">딜러 활동</a>
    <a href="#/inquiries" class="${on('#/inquiries')}">문의${A.inquiries.filter(q => q.status === 'open').length ? `<span class="pill">${A.inquiries.filter(q => q.status === 'open').length}</span>` : ''}</a>
    <a href="#/coupons" class="${on('#/coupons')}">쿠폰·포인트</a>
    <a href="#/banners" class="${on('#/banners')}">배너</a>
    <a href="#/notices" class="${on('#/notices')}">공지</a>
    <a href="#/settings" class="${on('#/settings')}">설정</a>
    <a href="index.html${DEMO ? location.search : ''}">딜러 화면</a>
    <button data-act="logout">로그아웃</button>`;
  const brand = document.querySelector('.brand'); if (brand && DEMO) brand.href = 'index.html' + location.search + '#/';
}

document.addEventListener('click', async e => {
  if (e.target.closest('[data-act="logout"]')) { await api.signOut(); location.href = 'index.html'; }
});

// ---------------------------------------------------------------- 브랜드 (모든 브랜드를 함께 보고, 골라 볼 수 있게)
const pBrand = p => p?.brand || '지커';
const orderBrands = o => [...new Set((o.order_items || []).map(i => { const v = A.variants.find(x => x.id === i.variant_id); return pBrand(v && A.products.find(p => p.id === v.product_id)); }))];
const dBrands = d => d?.brands?.length ? d.brands : [];
const brandTag = b => `<b class="brtag">${esc(b)}</b>`;
const brandFilter = () => A.brands.length < 2 ? '' : `<div class="bfil">${['', ...A.brands.map(b => b.name)].map(b => `<button type="button" data-bf="${esc(b)}" class="${b === A.bf ? 'on' : ''}">${b ? esc(b) : '전체'}</button>`).join('')}</div>`;
const bindBrandFilter = again => $$('[data-bf]').forEach(b => b.onclick = () => again(b.dataset.bf));

// ---------------------------------------------------------------- 주문 현황
function filteredOrders() {
  const { st, q, from, to } = A.f;
  const qq = q.trim().toLowerCase();
  return A.orders.filter(o => {
    if (st !== 'all' && o.status !== st) return false;
    if (A.bf && !orderBrands(o).includes(A.bf)) return false;
    const local = new Date(o.created_at).toLocaleDateString('sv-SE'); // YYYY-MM-DD (로컬)
    if (from && local < from) return false;
    if (to && local > to) return false;
    if (qq) {
      const hay = [o.order_no, o.depositor_name, o.ship_name, o.dealers?.company, o.dealers?.branch, o.dealers?.manager_name, o.tracking_no, ...(o.order_items || []).map(i => i.product_name + ' ' + i.option_name)].join(' ').toLowerCase();
      if (!hay.includes(qq)) return false;
    }
    return true;
  });
}

function viewOrders() {
  const all = A.orders;
  const cnt = s => all.filter(o => o.status === s);
  const sum = arr => arr.reduce((a, o) => a + o.total, 0);
  const kpis = [['all', '전체', all.filter(o => o.status !== 'cancelled')], ...Object.keys(STATUS).map(s => [s, STATUS[s], cnt(s)])].filter(k => k[0] !== 'cancelled' || k[2].length);
  const list = filteredOrders();
  const now = Date.now();

  app().innerHTML = `
  <div class="page-head">
    <div><div class="eyebrow">Orders</div><h1>주문 현황</h1></div>
    <div class="bar" style="margin:0"><button class="btn sm ghost" id="refresh">새로고침</button>${window.SHEET_URL ? `<button class="btn sm ghost" id="resync" title="시트를 지금 쇼핑몰 데이터로 새로 덮어씁니다">시트 다시 맞추기</button><a class="btn sm pri" href="${esc(window.SHEET_URL)}" target="_blank" rel="noopener">구글 시트 열기 ↗</a>` : ''}<button class="btn sm ghost" id="csv">CSV 다운로드</button></div>
  </div>
  <div class="kpis" style="grid-template-columns:repeat(${kpis.length},1fr)">
    ${kpis.map(([k, l, arr]) => `<button class="kpi ${A.f.st === k ? 'on' : ''}" data-st="${k}"><div class="l">${l}</div><div class="v">${arr.length}</div><div class="s">${won(sum(arr))}원</div></button>`).join('')}
  </div>
  <div class="bar">
    <input type="search" id="q" placeholder="주문번호 · 딜러 · 입금자 · 상품 검색" value="${esc(A.f.q)}">
    <input type="date" id="from" value="${A.f.from}"> ~ <input type="date" id="to" value="${A.f.to}">
    <span class="sp"></span><span class="small mut">${list.length}건 · ${won(sum(list))}원</span>
  </div>
  ${brandFilter()}
  <div class="tbl-wrap"><table class="tbl orders-tbl">
    <thead><tr><th>주문번호 · 일시</th><th>주문자 · 딜러</th><th>품목</th><th class="n">금액</th><th>입금자</th><th>상태</th><th>입금기한 · 송장</th></tr></thead>
    <tbody>
    ${!list.length ? `<tr><td colspan="7" class="mut" style="text-align:center;padding:40px">해당하는 주문이 없습니다.</td></tr>` : list.map(o => {
      const items = o.order_items || [];
      const qty = items.reduce((a, i) => a + i.qty, 0);
      const over = o.status === 'pending_payment' && new Date(o.pay_deadline) < now;
      const open = A.open.has(o.id);
      return `
      <tr class="main ${open ? 'open' : ''}" data-id="${o.id}">
        <td><div class="no">${esc(o.order_no)}</div><div class="d">${fmtDT(o.created_at)}</div></td>
        <td>${A.brands.length > 1 ? `<div>${orderBrands(o).map(brandTag).join('')}</div>` : ''}<b>${esc(o.orderer_name || o.dealers?.manager_name || '')}</b><div class="d">${dealerName(o.dealers)}</div></td>
        <td>${items[0] ? esc(items[0].product_name) + (items.length > 1 ? ` <span class="mut">외 ${items.length - 1}건</span>` : '') : ''} <span class="mut">· ${qty}개</span></td>
        <td class="n">${won(o.total)}</td>
        <td>${o.pay_method === 'card' ? `<span class="paytag ${o.payment_key ? 'ok' : ''}">카드${o.payment_key ? '' : ' 대기'}</span>` : esc(o.depositor_name)}</td>
        <td>${statusBadge(o.status)}${o.paid_notified_at && o.status === 'pending_payment' ? `<div class="d" style="color:var(--ok);font-weight:700">● 입금 알림</div>` : ''}${o.tax_invoice ? `<div class="d" style="color:${o.tax_issued ? 'var(--ok)' : 'var(--acc)'}">계산서 ${o.tax_issued ? '발행됨' : '요청'}</div>` : ''}</td>
        <td class="d">${o.status === 'pending_payment' ? `<span class="${over ? 'over' : ''}">${fmtDT(o.pay_deadline)}${over ? ' 초과' : ''}</span>` : o.tracking_no ? `${esc(o.carrier || '')} ${esc(o.tracking_no)}` : ''}</td>
      </tr>
      ${open ? orderDetail(o) : ''}`;
    }).join('')}
    </tbody>
  </table></div>`;

  bindBrandFilter(b => { A.bf = b; viewOrders(); });
  $$('.kpi').forEach(b => b.onclick = () => { A.f.st = b.dataset.st; viewOrders(); });
  $('#q').oninput = e => { A.f.q = e.target.value; clearTimeout(viewOrders._t); viewOrders._t = setTimeout(() => { viewOrders(); const q = $('#q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 250); };
  $('#from').onchange = e => { A.f.from = e.target.value; viewOrders(); };
  $('#to').onchange = e => { A.f.to = e.target.value; viewOrders(); };
  $('#refresh').onclick = async () => { await reload(); viewOrders(); toast('최신 주문을 불러왔습니다'); };
  $('#resync') && ($('#resync').onclick = async () => {
    if (!await ask('구글 시트를 지금 쇼핑몰 데이터로 다시 맞출까요?\n주문 · 주문상품 · 딜러 · 문의 시트를 비우고 새로 채웁니다. (메일은 안 나가요)', { ok: '다시 맞추기' })) return;
    try { const r = await api.resyncSheets(); toast(`시트로 보냈습니다 · 주문 ${r.orders}건 · 딜러 ${r.dealers}곳 · 문의 ${r.inquiries}건 (반영까지 몇 초~1분)`, 5000); }
    catch (e) { toast(/admin_resync_sheets/.test(e.message || '') ? 'SQL 38번을 먼저 실행해 주세요' : errMsg(e), 5000); }
  });
  $('#csv').onclick = () => downloadCSV(list);
  $$('tr.main').forEach(tr => tr.onclick = () => { const id = +tr.dataset.id; A.open.has(id) ? A.open.delete(id) : A.open.add(id); viewOrders(); });
  bindDetail();
}

function orderDetail(o) {
  const items = o.order_items || [], d = o.dealers || {};
  const isCard = o.pay_method === 'card', cardPaid = isCard && !!o.payment_key;
  const next = (isCard && o.status === 'pending_payment') ? null   // 카드 주문은 결제되면 자동으로 입금확인
    : { pending_payment: ['paid', '입금 확인'], paid: ['preparing', '출고 준비'], preparing: ['shipped', '배송 시작 (송장 필요)'], shipped: ['delivered', '배송 완료'] }[o.status];
  return `
  <tr class="detail"><td colspan="7"><div class="in" data-oid="${o.id}">
    <div>
      <table>${items.map(i => `<tr><td>${esc(i.product_name)} <span class="mut">· ${esc(i.option_name)} · ${esc(i.sku || '')}</span></td><td class="n">${i.discount_rate ? `<span style="color:var(--acc)">${i.discount_rate}%↓</span> ` : ''}${won(i.unit_price)} × ${i.qty}</td><td class="n">${won(i.line_total)}원</td></tr>`).join('')}
        <tr><td class="mut">배송비</td><td></td><td class="n">${o.shipping_fee ? won(o.shipping_fee) + '원' : '무료'}</td></tr>
        ${o.kit_discount ? `<tr><td class="mut">패키지 할인 · ${esc((o.kits || []).map(k => `${k.name} ×${k.qty}`).join(', '))}</td><td></td><td class="n" style="color:var(--acc)">−${won(o.kit_discount)}원</td></tr>` : ''}
        ${o.coupon_discount ? `<tr><td class="mut">쿠폰 · ${esc(o.coupon_name || '')}</td><td></td><td class="n" style="color:var(--acc)">−${won(o.coupon_discount)}원</td></tr>` : ''}
        ${o.points_used ? `<tr><td class="mut">포인트 사용</td><td></td><td class="n" style="color:var(--acc)">−${won(o.points_used)}원</td></tr>` : ''}
        <tr><td><b>합계</b></td><td></td><td class="n"><b>${won(o.total)}원</b></td></tr></table>
      ${o.status !== 'cancelled' ? `
      <div class="stat-btns">
        ${next ? `<button class="btn sm pri" data-next="${next[0]}">${next[1]} →</button>` : ''}
        ${isCard && o.status === 'pending_payment' ? '<span class="small mut">카드 결제 대기 중 · 결제되면 자동 입금확인, 30분 지나면 자동 취소</span>' : ''}
        ${cardPaid ? `<button class="btn sm ghost del-btn" data-cardcancel>결제 취소 (카드 환불)</button>`
          : o.status !== 'delivered' ? `<button class="btn sm ghost" data-cancel>${o.status === 'shipped' ? '주문 취소' : '주문 취소 (재고 복원)'}</button>` : ''}
        ${isCard && o.status === 'pending_payment' ? '' : `<select data-set title="상태 직접 변경" class="btn sm ghost" style="padding:6px 8px">
          <option value="">상태 직접 변경…</option>${FLOW.filter(s => s !== o.status && !(isCard && s === 'pending_payment')).map(s => `<option value="${s}">${STATUS[s]}</option>`).join('')}
        </select>`}
      </div>` : `<p class="small mut" style="margin-top:12px">취소 · ${fmtDT(o.cancelled_at)} · ${esc(o.cancel_reason || '')}</p>`}
    </div>
    <div>
      <dl>
        <dt>결제</dt><dd>${isCard ? `<b>카드</b>${cardPaid ? ` · 승인 ${fmtDT(o.pay_info?.approvedAt)}${o.pay_info?.method ? ` · ${esc(o.pay_info.method)}` : ''}${o.pay_info?.installment ? ` · ${o.pay_info.installment}개월` : ''}${o.pay_info?.receiptUrl ? ` · <a href="${esc(o.pay_info.receiptUrl)}" target="_blank" rel="noopener" style="text-decoration:underline">영수증 ↗</a>` : ''}${o.pay_info?.cancelledAt ? ` · <b style="color:var(--bad)">환불 ${fmtDT(o.pay_info.cancelledAt)}</b>` : ''}` : ' · 결제 대기'}` : `무통장 입금 · 입금자 ${esc(o.depositor_name || '-')}`}</dd>
        <dt>딜러</dt><dd>${esc(d.company || '')} ${esc(d.branch || '')} · ${esc(d.manager_name || '')} ${esc(d.phone || '')}</dd>
        ${o.orderer_name ? `<dt>주문자</dt><dd>${esc(o.orderer_name)} · ${esc(o.orderer_phone || '')}</dd>` : ''}
        <dt>받는 분</dt><dd>${esc(o.ship_name)} · ${esc(o.ship_phone)}${/다른 주소 배송|고객 직접 배송/.test(o.memo || '') ? ' <span class="badge st-preparing">다른 주소</span>' : ''}</dd>
        <dt>배송지</dt><dd>${esc(o.ship_address)}</dd>
        ${o.memo ? `<dt>요청사항</dt><dd>${esc(o.memo)}</dd>` : ''}
        ${o.tax_invoice ? `<dt>세금계산서</dt><dd><b>발행 요청</b> · ${esc(o.tax_biz_no || '')} · ${esc(o.tax_email || '')}
          <label class="small" style="margin-left:8px"><input type="checkbox" data-taxdone ${o.tax_issued ? 'checked' : ''}> 발행 완료</label></dd>` : ''}
        <dt>처리 이력</dt><dd class="small">주문 ${fmtDT(o.created_at)}${o.paid_notified_at ? `<br><b style="color:var(--ok)">딜러 입금 알림 ${fmtDT(o.paid_notified_at)}</b>` : ''}${o.paid_at ? `<br>입금확인 ${fmtDT(o.paid_at)}` : ''}${o.shipped_at ? `<br>출고 ${fmtDT(o.shipped_at)}` : ''}${o.delivered_at ? `<br>배송완료 ${fmtDT(o.delivered_at)}${o.delivered_by === 'dealer' ? ' (딜러 수령 확인)' : o.delivered_by === 'auto' ? ' (자동)' : ''}` : ''}</dd>
      </dl>
      <div class="ship">
        <select data-carrier><option value="">택배사</option>${CARRIERS.map(c => `<option ${o.carrier === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
        <input data-tracking placeholder="송장번호" value="${esc(o.tracking_no || '')}">
        <button class="btn sm" data-saveship>저장</button>
      </div>
      ${o.tracking_no && trackUrl(o.carrier, o.tracking_no) ? `<a class="small" href="${esc(trackUrl(o.carrier, o.tracking_no))}" target="_blank" rel="noopener" style="display:inline-block;margin-top:6px;text-decoration:underline">${esc(o.carrier || '')} ${esc(o.tracking_no)} 배송 조회 ↗</a>` : ''}
      <textarea data-memo rows="2" placeholder="관리자 메모 (딜러에게 보이지 않음)">${esc(o.admin_memo || '')}</textarea>
      <button class="btn sm ghost" data-savememo style="margin-top:6px">메모 저장</button>
    </div>
  </div></td></tr>`;
}

function bindDetail() {
  $$('.detail .in').forEach(box => {
    const id = +box.dataset.oid, o = A.orders.find(x => x.id === id);
    const cardPaid = o.pay_method === 'card' && !!o.payment_key;
    const ship = () => ({ carrier: $('[data-carrier]', box).value || null, tracking_no: $('[data-tracking]', box).value.trim() || null });
    const set = async (patch, msg) => {
      try { await api.updOrder(id, patch); await reload(); viewOrders(); toast(msg); }
      catch (e) { toast(errMsg(e), 4000); }
    };
    const nx = $('[data-next]', box);
    if (nx) nx.onclick = async () => {
      const st = nx.dataset.next;
      if (st === 'paid' && !await ask(`입금 확인 처리할까요?\n입금자 ${o.depositor_name || '-'} · ${won(o.total)}원\n딜러에게 입금 확인 메일이 발송됩니다.`, { ok: '입금 확인' })) return;
      if (st === 'shipped') {
        const s = ship();
        if (!s.carrier) return toast('택배사를 선택해 주세요');
        if (!s.tracking_no && s.carrier !== '직접배송') return toast('송장번호를 입력해 주세요');
        return set({ status: st, ...s }, `${o.order_no} 배송 시작`);
      }
      set({ status: st }, `${o.order_no} → ${STATUS[st]}`);
    };
    const cc = $('[data-cancel]', box);
    if (cc) cc.onclick = () => {
      const why = prompt(`${o.status === 'shipped' ? '이미 출고된 주문이라 재고는 되돌리지 않습니다.\n' : ''}${o.points_used ? `사용한 포인트 ${won(o.points_used)}P는 딜러에게 자동으로 돌려줍니다.\n` : ''}취소 사유 (딜러에게 표시됩니다)`, '관리자 취소');
      if (why === null) return;  // 사유 입력이 필요해 prompt 유지
      set({ status: 'cancelled', cancel_reason: why || '관리자 취소' }, `${o.order_no} 취소${o.status === 'shipped' ? '' : ' · 재고 복원'}`);
    };
    const ccard = $('[data-cardcancel]', box);
    if (ccard) ccard.onclick = async () => {
      const why = prompt(`카드 결제 ${won(o.total)}원을 전액 환불하고 주문을 취소합니다.${o.status === 'shipped' ? '\n이미 출고된 주문이라 재고는 되돌리지 않습니다.' : ''}\n취소 사유 (딜러에게 표시됩니다)`, '관리자 취소');
      if (why === null) return;
      ccard.disabled = true; ccard.textContent = '환불 처리 중…';
      try { await api.cancelCard(id, why || '관리자 취소'); await reload(); viewOrders(); toast(`${o.order_no} 카드 결제를 취소(환불)했습니다`); }
      catch (e) { toast(errMsg(e), 5000); ccard.disabled = false; ccard.textContent = '결제 취소 (카드 환불)'; }
    };
    const sel = $('[data-set]', box);
    if (sel) sel.onchange = async () => { if (sel.value === 'cancelled' && cardPaid) { sel.value = ''; return toast('카드 결제 주문은 [결제 취소 (카드 환불)] 버튼으로 취소해 주세요', 4000); } if (sel.value && await ask(`상태를 '${STATUS[sel.value]}'(으)로 바꿀까요?`)) set({ status: sel.value }, '상태를 변경했습니다'); else sel.value = ''; };
    $('[data-saveship]', box).onclick = () => set(ship(), '송장 정보를 저장했습니다');
    const tx = $('[data-taxdone]', box);
    if (tx) tx.onchange = () => set({ tax_issued: tx.checked }, tx.checked ? '세금계산서 발행 완료로 표시했습니다' : '발행 완료 표시를 해제했습니다');
    $('[data-savememo]', box).onclick = () => set({ admin_memo: $('[data-memo]', box).value.trim() || null }, '메모를 저장했습니다');
  });
}

function downloadCSV(list) {
  const head = ['주문일시', '주문번호', '상태', '딜러사', '지점', '담당자', '딜러연락처', '상품', '옵션', 'SKU', '단가', '수량', '금액', '배송비', '주문총액', '입금자', '받는분', '받는분연락처', '배송지', '요청사항', '택배사', '송장번호', '입금확인일시', '출고일시', '배송완료일시', '관리자메모', '주문자', '주문자연락처', '세금계산서', '사업자번호', '계산서이메일', '쿠폰', '쿠폰할인', '포인트사용', '결제수단', '패키지할인', '패키지'];
  const rows = [];
  for (const o of list) for (const [k, i] of (o.order_items || []).entries()) {
    const d = o.dealers || {};
    rows.push([fmtDT(o.created_at), o.order_no, STATUS[o.status], d.company, d.branch, d.manager_name, d.phone, i.product_name, i.option_name, i.sku, i.unit_price, i.qty, i.line_total,
      k === 0 ? o.shipping_fee : '', k === 0 ? o.total : '', o.depositor_name, o.ship_name, o.ship_phone, o.ship_address, o.memo, o.carrier, o.tracking_no, fmtDT(o.paid_at), fmtDT(o.shipped_at), fmtDT(o.delivered_at), o.admin_memo,
      o.orderer_name, o.orderer_phone, o.tax_invoice ? (o.tax_issued ? '발행완료' : '요청') : '', o.tax_biz_no, o.tax_email, k === 0 ? o.coupon_name : '', k === 0 ? o.coupon_discount || '' : '', k === 0 ? o.points_used || '' : '', o.pay_method === 'card' ? (o.pay_info?.cancelledAt ? '카드(환불)' : o.payment_key ? '카드' : '카드(미결제)') : '무통장',
      k === 0 ? o.kit_discount || '' : '', k === 0 ? (o.kits || []).map(x => `${x.name}×${x.qty}`).join(', ') : '']);
  }
  const csv = [head, ...rows].map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `주문내역_${new Date().toLocaleDateString('sv-SE')}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------------------------------------------------------------- 재고 · 가격
function viewStock() {
  A.dirty = {};
  const totalStock = A.variants.filter(v => v.active).reduce((a, v) => a + v.stock, 0);
  const sold = A.variants.filter(v => v.active && v.stock <= 0 && !A.products.find(p => p.id === v.product_id)?.preorder).length;
  app().innerHTML = `
  <div class="page-head">
    <div><div class="eyebrow">Stock · ${A.variants.length} SKU</div><h1>재고 · 가격</h1></div>
    <div class="small mut" style="text-align:right">총 재고 <b class="num" style="color:var(--ink)">${won(totalStock)}</b>개 · 품절 <b class="num" style="color:var(--bad)">${sold}</b>개 옵션<br>재고를 0으로 두면 딜러 화면에서 자동으로 품절 처리됩니다.</div>
  </div>
  <div class="bar"><input type="search" id="sq" placeholder="상품 · 옵션 · SKU 검색"><label class="small"><input type="checkbox" id="onlylow"> 품절·5개 이하만</label></div>
  ${brandFilter()}
  <div class="tbl-wrap"><table class="tbl" id="stbl">
    <thead><tr><th>SKU</th><th>옵션</th><th class="n">공급가</th><th class="n">소비자가</th><th class="n">재고</th><th class="n">최소수량</th><th>판매</th></tr></thead>
    <tbody>
    ${A.products.map((p, pi) => {
      if (A.bf && pBrand(p) !== A.bf) return '';
      const vs = A.variants.filter(v => v.product_id === p.id);
      return `
      <tr class="grp ${p.active ? '' : 'off'}" data-pid="${p.id}"><td colspan="6"><span class="sorter"><button type="button" data-mv="-1" data-pid="${p.id}" title="위로" ${pi === 0 ? 'disabled' : ''}>▲</button><button type="button" data-mv="1" data-pid="${p.id}" title="아래로" ${pi === A.products.length - 1 ? 'disabled' : ''}>▼</button></span>${pi + 1}. ${A.brands.length > 1 ? brandTag([pBrand(p), p.car].filter(Boolean).join(' ')) : ''}${esc(p.name)} <span class="mut" style="font-weight:400">· ${esc(p.category || '')}</span></td>
        <td><div class="flags">
          <label class="small arr-in" title="적으면 딜러 화면에 '○○ 입고 예정' 태그가 붙어요. 재고가 있으면 주문 가능(입고 후 발송), 재고 0이면 입고 알림만. 물건이 들어오면 칸을 비우세요.">입고 예정 <input data-parr="${p.id}" value="${esc(p.arrival)}" placeholder="예) 10월 중"></label>
          ${'preorder' in p ? `<label class="small" title="켜면 재고와 상관없이 공동구매 신청만 받아요. 물건이 들어와 바로 팔 때는 끄세요."><input type="checkbox" class="toggle" data-pflag="preorder" data-pid="${p.id}" ${p.preorder ? 'checked' : ''}> 공동구매</label>` : ''}
          <label class="small"><input type="checkbox" class="toggle" data-pflag="is_new" data-pid="${p.id}" ${p.is_new ? 'checked' : ''}> <span class="fl-new">NEW</span></label>
          <label class="small"><input type="checkbox" class="toggle" data-pflag="is_best" data-pid="${p.id}" ${p.is_best ? 'checked' : ''}> <span class="fl-best">BEST</span></label>
          <label class="small"><input type="checkbox" class="toggle" data-pact="${p.id}" ${p.active ? 'checked' : ''}> 상품 노출</label>
          <button class="btn sm ghost" data-pedit="${p.id}" type="button">문구 수정</button>
        </div></td></tr>
      ${vs.map(v => `
      <tr class="${v.active ? '' : 'off'}" data-vid="${v.id}" data-s="${esc((p.name + ' ' + v.option_name + ' ' + v.sku).toLowerCase())}" data-low="${v.stock <= 5 ? 1 : 0}">
        <td class="no small">${esc(v.sku)}</td>
        <td>${esc(v.option_name)} ${p.preorder ? '' : v.stock <= 0 ? '<span class="badge b-soldout">품절</span>' : v.stock <= 5 ? '<span class="badge b-low">적음</span>' : ''}</td>
        <td class="n"><input class="num" data-k="price" value="${v.price}" inputmode="numeric"></td>
        <td class="n"><input class="num" data-k="retail_price" value="${v.retail_price ?? ''}" inputmode="numeric"></td>
        <td class="n"><input class="num" data-k="stock" value="${v.stock}" inputmode="numeric"></td>
        <td class="n"><input class="num" data-k="min_qty" value="${v.min_qty}" inputmode="numeric" style="width:60px"></td>
        <td><input type="checkbox" class="toggle" data-k="active" ${v.active ? 'checked' : ''}></td>
      </tr>`).join('')}`;
    }).join('')}
    </tbody>
  </table></div>
  <div class="savebar" id="savebar"><span id="dirtyn"></span><span class="sp" style="flex:1"></span><button class="btn sm" id="undo">되돌리기</button><button class="btn sm pri" id="save">저장</button></div>`;

  const filt = () => {
    const q = $('#sq').value.trim().toLowerCase(), low = $('#onlylow').checked;
    $$('#stbl tr[data-vid]').forEach(tr => tr.style.display = (!q || tr.dataset.s.includes(q)) && (!low || tr.dataset.low === '1') ? '' : 'none');
  };
  $('#sq').oninput = filt; $('#onlylow').onchange = filt;
  bindBrandFilter(async b => {
    if (Object.keys(A.dirty).length && !await ask('저장하지 않은 변경이 있어요. 버리고 이동할까요?', { ok: '버리고 이동' })) return;
    A.bf = b; viewStock();
  });

  $$('#stbl tr[data-vid]').forEach(tr => {
    const id = +tr.dataset.vid, v = A.variants.find(x => x.id === id);
    $$('[data-k]', tr).forEach(inp => {
      inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', () => {
        const k = inp.dataset.k;
        let val = inp.type === 'checkbox' ? inp.checked : inp.value.replace(/[^\d]/g, '');
        if (inp.type !== 'checkbox') { inp.value = val; val = val === '' ? (k === 'retail_price' ? null : 0) : +val; }
        A.dirty[id] = A.dirty[id] || {};
        if (val === v[k]) delete A.dirty[id][k]; else A.dirty[id][k] = val;
        if (!Object.keys(A.dirty[id]).length) delete A.dirty[id];
        inp.classList.toggle('dirty', val !== v[k]);
        const n = Object.keys(A.dirty).length;
        $('#savebar').classList.toggle('show', n > 0);
        $('#dirtyn').textContent = `${n}개 옵션 변경됨`;
      });
    });
  });
  $('#undo').onclick = viewStock;
  $('#save').onclick = async () => {
    const btn = $('#save'); btn.disabled = true;
    try {
      for (const [id, patch] of Object.entries(A.dirty)) {
        if (patch.min_qty !== undefined && patch.min_qty < 1) patch.min_qty = 1;
        await api.updVariant(+id, patch);
      }
      const n = Object.keys(A.dirty).length;
      await reload(); viewStock(); toast(`${n}개 옵션을 저장했습니다`);
    } catch (e) { toast(errMsg(e), 4000); btn.disabled = false; }
  };
  $$('[data-pedit]').forEach(b => b.onclick = () => editProduct(+b.dataset.pedit));
  // 상품 노출 순서: 위·아래 상품과 자리 바꾸기 (딜러 화면 목록 순서)
  $$('[data-mv]').forEach(b => b.onclick = async () => {
    const list = [...A.products], i = list.findIndex(p => p.id === +b.dataset.pid), j = i + +b.dataset.mv;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    try {
      const changes = list.map((p, k) => ({ p, sort: k + 1 })).filter(x => x.p.sort !== x.sort);
      for (const x of changes) await api.updProduct(x.p.id, { sort: x.sort });
      await reload(); viewStock(); toast('노출 순서를 바꿨습니다');
    } catch (e) { toast(errMsg(e), 4000); }
  });
  $$('[data-parr]').forEach(inp => inp.onchange = async () => {
    const val = inp.value.trim().replace(/\s*입고\s*예정$/, '') || null;   // '10월 중 입고 예정'이라고 적어도 '10월 중'만 저장
    try { await api.updProduct(+inp.dataset.parr, { arrival: val }); await reload(); viewStock(); toast(val ? `입고 예정: ${val}` : '입고 예정 표시를 지웠습니다'); }
    catch (e) { toast(errMsg(e), 4000); }
  });
  $$('[data-pflag]').forEach(cb => cb.onchange = async () => {
    const k = cb.dataset.pflag, nm = k === 'is_new' ? 'NEW' : 'BEST';
    try { await api.updProduct(+cb.dataset.pid, { [k]: cb.checked }); await reload(); viewStock(); toast(k === 'preorder' ? (cb.checked ? '공동구매로 바꿨습니다' : '공동구매를 껐습니다 · 재고 수량대로 판매돼요') : cb.checked ? `${nm} 딱지를 붙였습니다` : `${nm} 딱지를 뗐습니다`); }
    catch (e) { toast(errMsg(e), 4000); cb.checked = !cb.checked; }
  });
  $$('[data-pact]').forEach(cb => cb.onchange = async () => {
    try { await api.updProduct(+cb.dataset.pact, { active: cb.checked }); await reload(); viewStock(); toast(cb.checked ? '상품을 노출합니다' : '상품을 숨겼습니다'); }
    catch (e) { toast(errMsg(e), 4000); }
  });
}

// ---------------------------------------------------------------- 딜러
function viewDealers() {
  const LBL = { pending: '승인대기', approved: '승인', rejected: '거절' };
  const cls = { pending: 'st-pending_payment', approved: 'st-paid', rejected: 'st-cancelled' };
  const list = [...A.dealers].filter(d => !d.is_admin && (!A.bf || dBrands(d).includes(A.bf))).sort((a, b) => (a.status === 'pending' ? -1 : 0) - (b.status === 'pending' ? -1 : 0));
  const stat = id => { const os = A.orders.filter(o => o.dealer_id === id && o.status !== 'cancelled'); return [os.length, os.reduce((a, o) => a + o.total, 0)]; };
  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Dealers · ${list.length}</div><h1>딜러</h1></div>
    <div class="small mut">승인된 딜러만 공급가를 보고 주문할 수 있습니다.</div></div>
  ${brandFilter()}
  <div class="tbl-wrap"><table class="tbl">
    <thead><tr><th>가입일</th><th>브랜드</th><th>딜러사 · 지점</th><th>담당자 · 연락처</th><th>이메일</th><th>사업자번호</th><th class="n">주문 · 누적금액</th><th>상태</th><th></th></tr></thead>
    <tbody>
    ${!list.length ? `<tr><td colspan="9" class="mut" style="text-align:center;padding:40px">${A.bf ? '이 브랜드 딜러가 없습니다.' : '아직 가입한 딜러가 없습니다.'}</td></tr>` : list.map(d => {
      const [n, s] = stat(d.id);
      return `<tr>
        <td class="d">${fmtDT(d.created_at)}</td>
        <td>${dBrands(d).map(brandTag).join('') || '<span class="mut">-</span>'}</td>
        <td>${dealerName(d)}<div class="d">${esc(d.address || '')}</div></td>
        <td>${esc(d.manager_name)}${d.position ? ` <span class="mut">${esc(d.position)}</span>` : ''}<div class="d">${esc(d.phone)}</div></td>
        <td class="small">${esc(d.email)}</td>
        <td class="small">${esc(d.biz_no || '-')}</td>
        <td class="n">${n}건<div class="d">${won(s)}원</div></td>
        <td><span class="badge ${cls[d.status]}">${LBL[d.status]}</span>${d.email_confirmed === false ? '<div class="d" style="color:var(--bad)">메일 미인증</div>' : ''}</td>
        <td><div class="acts">
          ${d.status !== 'approved' ? `<button class="btn sm pri" data-ds="approved" data-id="${d.id}">승인</button>` : ''}
          ${d.status !== 'rejected' ? `<button class="btn sm ghost" data-ds="rejected" data-id="${d.id}">${d.status === 'approved' ? '이용 중지' : '거절'}</button>` : ''}
          <button class="btn sm ghost" data-dedit="${d.id}">정보 수정</button>
          ${n ? '' : `<button class="btn sm ghost del-btn" data-del="${d.id}" title="주문 내역이 없는 계정만 삭제할 수 있어요">삭제</button>`}
        </div></td></tr>`;
    }).join('')}
    </tbody></table></div>`;
  bindBrandFilter(b => { A.bf = b; viewDealers(); });
  $$('[data-del]').forEach(b => b.onclick = async () => {
    const d = A.dealers.find(x => x.id === b.dataset.del);
    if (!await ask(`${d.company} ${d.branch || ''} (${d.email})\n계정을 완전히 삭제할까요?\n로그인 계정·딜러 정보·문의 내역이 모두 지워지며 되돌릴 수 없습니다.`, { ok: '삭제', danger: true })) return;
    try { await api.delDealer(d.id); await reload(); viewDealers(); toast('계정을 삭제했습니다'); }
    catch (e) { toast(errMsg(e), 5000); }
  });
  $$('[data-dedit]').forEach(b => b.onclick = () => editDealer(b.dataset.dedit));
  $$('[data-ds]').forEach(b => b.onclick = async () => {
    const d = A.dealers.find(x => x.id === b.dataset.id), st = b.dataset.ds;
    if (!await ask(`${d.company} ${d.branch || ''}\n${st === 'approved' ? '승인' : '거절 / 이용 중지'} 하시겠습니까?`, { danger: st !== 'approved' })) return;
    try { await api.updDealer(d.id, { status: st }); await reload(); viewDealers(); toast(st === 'approved' ? '승인했습니다' : '처리했습니다'); }
    catch (e) { toast(errMsg(e), 4000); }
  });
}

// ---------------------------------------------------------------- 설정
// ---------------------------------------------------------------- 공지
function viewNotices() {
  const ed = A.editNotice ? A.notices.find(n => n.id === A.editNotice) : null;
  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Notice · ${A.notices.length}</div><h1>공지사항</h1></div>
    <div class="small mut">필독 공지는 딜러가 접속하면 팝업으로 떠요. 일반 공지는 사이트 맨 아래 '공지사항'에서 볼 수 있어요.</div></div>
  <div class="ntc-admin">
    <form id="nf" class="panel" novalidate>
      <h2>${ed ? '공지 수정' : '새 공지'}</h2>
      <div class="field"><label>제목<em>*</em></label><input name="title" value="${esc(ed?.title)}" placeholder="예) 10월 9일 한글날 휴무 안내"></div>
      <div class="field"><label>내용</label><textarea name="body" rows="6" placeholder="팝업과 공지사항에 그대로 보여요.">${esc(ed?.body)}</textarea></div>
      <label class="check"><input type="checkbox" name="pinned" ${ed?.pinned ? 'checked' : ''}> <span><b>필독</b> — 접속 시 팝업으로 보여줌 (딜러가 '오늘 하루 보지 않기' 가능)</span></label>
      <div style="display:flex;gap:8px"><button class="btn pri" type="submit">${ed ? '수정 저장' : '공지 올리기'}</button>${ed ? '<button class="btn ghost" type="button" id="cancelEd">취소</button>' : ''}</div>
    </form>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>제목</th><th>등록일</th><th>상태</th><th></th></tr></thead>
      <tbody>${!A.notices.length ? '<tr><td colspan="4" class="mut" style="text-align:center;padding:40px">등록된 공지가 없습니다.</td></tr>' : A.notices.map(n => `
        <tr class="${n.active ? '' : 'off'}">
          <td>${n.pinned ? '<span class="badge st-pending_payment">필독</span> ' : ''}<b>${esc(n.title)}</b><div class="d">${esc((n.body || '').split('\n')[0])}</div></td>
          <td class="d">${fmtDT(n.created_at)}</td>
          <td>${n.active ? '<span class="badge st-paid">게시중</span>' : '<span class="badge st-cancelled">숨김</span>'}</td>
          <td><div class="acts">
            <button class="btn sm ghost" data-ned="${n.id}">수정</button>
            <button class="btn sm ghost" data-nact="${n.id}">${n.active ? '숨기기' : '다시 게시'}</button>
            <button class="btn sm ghost" data-ndel="${n.id}">삭제</button>
          </div></td></tr>`).join('')}</tbody>
    </table></div>
  </div>`;
  const f = $('#nf');
  f.onsubmit = async e => {
    e.preventDefault();
    const title = f.title.value.trim();
    if (!title) return toast('제목을 입력해 주세요');
    try {
      await api.saveNotice(A.editNotice, { title, body: f.body.value.trim() || null, pinned: f.pinned.checked });
      toast(A.editNotice ? '공지를 수정했습니다' : '공지를 올렸습니다');
      A.editNotice = null; await reload(); viewNotices();
    } catch (err) { toast(errMsg(err), 4000); }
  };
  $('#cancelEd') && ($('#cancelEd').onclick = () => { A.editNotice = null; viewNotices(); });
  $$('[data-ned]').forEach(b => b.onclick = () => { A.editNotice = +b.dataset.ned; viewNotices(); window.scrollTo(0, 0); });
  $$('[data-nact]').forEach(b => b.onclick = async () => {
    const n = A.notices.find(x => x.id === +b.dataset.nact);
    try { await api.saveNotice(n.id, { active: !n.active }); await reload(); viewNotices(); toast(n.active ? '공지를 숨겼습니다' : '공지를 다시 게시했습니다'); }
    catch (e) { toast(errMsg(e), 4000); }
  });
  $$('[data-ndel]').forEach(b => b.onclick = async () => {
    const n = A.notices.find(x => x.id === +b.dataset.ndel);
    if (!await ask(`'${n.title}' 공지를 삭제할까요?\n되돌릴 수 없습니다.`, { ok: '삭제', danger: true })) return;
    try { await api.delNotice(n.id); if (A.editNotice === n.id) A.editNotice = null; await reload(); viewNotices(); toast('공지를 삭제했습니다'); }
    catch (e) { toast(errMsg(e), 4000); }
  });
}

function viewSettings() {
  const s = A.settings;
  const tiers = [...(s.qty_discounts || []), {}, {}, {}].slice(0, 3);
  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Settings</div><h1>설정</h1></div></div>
  <form id="sf" class="set-grid" novalidate>
    <div class="panel">
      <h2>입금 계좌</h2>
      <div class="grid2">
        <div class="field"><label>은행</label><input name="bank_name" value="${esc(s.bank_name)}"></div>
        <div class="field"><label>예금주</label><input name="bank_holder" value="${esc(s.bank_holder)}"></div>
      </div>
      <div class="field"><label>계좌번호</label><input name="bank_account" value="${esc(s.bank_account)}"></div>
      <h2 style="margin-top:18px">주문 · 배송</h2>
      <div class="field open-sw">
        <label class="check"><input type="checkbox" name="orders_open" ${s.orders_open === false ? '' : 'checked'}> <span><b>주문 받기</b> — 끄면 딜러는 장바구니·견적서까지만 쓰고 주문은 할 수 없어요 (관리자 계정은 테스트 주문 가능)</span></label>
        <textarea name="orders_closed_msg" rows="2" placeholder="주문을 닫았을 때 장바구니에 보이는 안내" style="margin-top:8px">${esc(s.orders_closed_msg)}</textarea>
      </div>
      <div class="grid2">
        <div class="field"><label>입금 기한 (일)</label><input name="pay_deadline_days" inputmode="numeric" value="${s.pay_deadline_days ?? 3}"><span class="hint">기한이 지나면 자동 취소 · 재고 복원</span></div>
        <div class="field"><label>자동 배송완료 (일)</label><input name="auto_deliver_days" inputmode="numeric" value="${s.auto_deliver_days ?? 3}"><span class="hint">배송 시작 후 이 기간이 지나면 자동 배송완료 · 딜러가 [받았어요]를 누르면 즉시 완료</span></div>
        <div class="field"><label>당일 출고 마감 시각</label><input name="same_day_cutoff" value="${esc(s.same_day_cutoff ?? '15:00')}" placeholder="15:00"><span class="hint">이 시각까지 입금 확인되면 당일 출고 · 비우면 안내 숨김</span></div>
        <div class="field"><label>배송비 (원)</label><input name="shipping_fee" inputmode="numeric" value="${s.shipping_fee ?? 0}"></div>
      </div>
      <div class="field"><label>무료배송 기준 금액 (원)</label><input name="free_shipping_over" inputmode="numeric" value="${s.free_shipping_over ?? ''}"><span class="hint">비워두면 항상 배송비 부과</span></div>
      <div class="field"><label>주문 완료 안내 문구</label><textarea name="notice" rows="3">${esc(s.notice)}</textarea></div>
      <div class="field"><label>배송 · 교환 안내 (상품 화면에 표시)</label><textarea name="ship_info" rows="5">${esc(s.ship_info)}</textarea></div>
      <h2 style="margin-top:18px">수량 구간 할인</h2>
      <p class="small mut" style="margin:-6px 0 12px">같은 상품(옵션 합산) 주문 수량이 기준 이상이면 공급가에서 할인됩니다. 비워 두면 할인 없음.</p>
      ${tiers.map((t, i) => `<div class="tier-row"><input name="tmin${i}" inputmode="numeric" value="${t.min ?? ''}" placeholder="수량"><span>개 이상</span><input name="trate${i}" inputmode="numeric" value="${t.rate ?? ''}" placeholder="%"><span>% 할인</span></div>`).join('')}
    </div>
    <div class="panel">
      <h2>사업자 정보</h2>
      <p class="small mut" style="margin:-6px 0 12px">사이트 하단, 약관, 견적서·거래명세서에 표시됩니다.</p>
      <div class="field"><label>상호</label><input name="biz_name" value="${esc(s.biz_name)}"></div>
      <div class="grid2">
        <div class="field"><label>대표자</label><input name="biz_owner" value="${esc(s.biz_owner)}"></div>
        <div class="field"><label>사업자등록번호</label><input name="biz_no" value="${esc(s.biz_no)}" placeholder="000-00-00000"></div>
      </div>
      <div class="field"><label>통신판매업 신고번호</label><input name="mail_order_no" value="${esc(s.mail_order_no)}" placeholder="예) 제2026-서울강남-0000호"></div>
      <div class="field"><label>사업장 주소</label><input name="biz_addr" value="${esc(s.biz_addr)}"></div>
      <div class="grid2">
        <div class="field"><label>대표 전화</label><input name="biz_phone" value="${esc(s.biz_phone)}"></div>
        <div class="field"><label>대표 이메일</label><input name="biz_email" value="${esc(s.biz_email)}"></div>
      </div>
      <div class="field"><label>개인정보 관리책임자</label><input name="privacy_officer" value="${esc(s.privacy_officer)}" placeholder="예) 홍길동 (대표)"></div>
      <button class="btn pri block" type="submit" style="margin-top:10px">설정 전체 저장</button>
    </div>
  </form>
  ${A.brands.length ? `<div class="panel br-panel">
    <h2>브랜드</h2>
    <p class="small mut" style="margin:-6px 0 12px">켠 브랜드만 딜러에게 보여요. 2개 이상 켜면 처음 들어온 사람에게 브랜드 선택 화면이 나와요.</p>
    ${A.brands.map(b => { const n = A.products.filter(p => p.active && pBrand(p) === b.name).length; return `<label class="br-row"><input type="checkbox" class="toggle" data-bron="${esc(b.name)}" ${b.active ? 'checked' : ''}><b>${esc(b.name)}</b><span class="mut">${esc(b.car || '')} · 노출 상품 ${n}개</span></label>`; }).join('')}
  </div>` : ''}`;
  $$('[data-bron]').forEach(c => c.onchange = async () => {
    const nm = c.dataset.bron, n = A.products.filter(p => p.active && pBrand(p) === nm).length;
    if (c.checked && !n) { c.checked = false; return toast(`${nm} 상품이 아직 없어요. 상품을 먼저 넣은 뒤 켜 주세요.`, 4000); }
    if (!c.checked && A.brands.filter(b => b.active).length < 2) { c.checked = true; return toast('브랜드는 하나 이상 켜져 있어야 해요'); }
    try { await api.updBrand(nm, { active: c.checked }); await reload(); viewSettings(); toast(c.checked ? `${nm}를 켰습니다` : `${nm}를 껐습니다`); }
    catch (e) { c.checked = !c.checked; toast(errMsg(e), 4000); }
  });
  $('#sf').onsubmit = async e => {
    e.preventDefault();
    const f = e.target, n = k => { const v = f[k].value.replace(/[^\d]/g, ''); return v === '' ? null : +v; }, t = k => f[k].value.trim() || null;
    const qty_discounts = [0, 1, 2].map(i => ({ min: n('tmin' + i), rate: n('trate' + i) })).filter(x => x.min && x.rate).sort((a, b) => a.min - b.min);
    if (qty_discounts.some(x => x.rate >= 100)) return toast('할인율은 100% 미만이어야 합니다');
    const patch = { bank_name: t('bank_name'), bank_holder: t('bank_holder'), bank_account: t('bank_account'),
      pay_deadline_days: n('pay_deadline_days') || 3, auto_deliver_days: n('auto_deliver_days') || 3, same_day_cutoff: t('same_day_cutoff'), orders_open: f.orders_open.checked, orders_closed_msg: t('orders_closed_msg'), shipping_fee: n('shipping_fee') || 0, free_shipping_over: n('free_shipping_over'),
      notice: t('notice'), ship_info: t('ship_info'), qty_discounts,
      biz_name: t('biz_name'), biz_owner: t('biz_owner'), biz_no: t('biz_no'), mail_order_no: t('mail_order_no'), biz_addr: t('biz_addr'),
      biz_phone: t('biz_phone'), biz_email: t('biz_email'), privacy_officer: t('privacy_officer') };
    if (patch.same_day_cutoff && !cutoffText(patch.same_day_cutoff)) return toast('당일 출고 마감 시각은 15:00 형식으로 적어 주세요');
    try { await api.updSettings(patch); await reload(); viewSettings(); toast('설정을 저장했습니다'); }
    catch (err) { toast(errMsg(err), 4000); }
  };
}

// ---------------------------------------------------------------- 1:1 문의
function viewInquiriesAdmin() {
  const ST = { open: ['답변 대기', 'st-pending_payment'], answered: ['답변 완료', 'st-paid'], closed: ['종료', 'st-cancelled'] };
  const list = A.inquiries.filter(q => A.inqF === 'all' || q.status === A.inqF);
  const cnt = k => A.inquiries.filter(q => k === 'all' || q.status === k).length;
  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Inquiry</div><h1>1:1 문의</h1></div>
    <div class="small mut">답변을 저장하면 딜러에게 메일로 알림이 갑니다.</div></div>
  <div class="filters">${[['open', '답변 대기'], ['answered', '답변 완료'], ['closed', '종료'], ['all', '전체']].map(([k, l]) => `<button class="chip ${A.inqF === k ? 'on' : ''}" data-f="${k}">${l} ${cnt(k)}</button>`).join('')}</div>
  ${!list.length ? '<div class="empty">해당하는 문의가 없습니다.</div>' : list.map(q => `
  <div class="panel inq-a" data-id="${q.id}">
    <div class="inq-h"><span class="badge ${ST[q.status][1]}">${ST[q.status][0]}</span><span class="cat-tag">${esc(q.category)}</span><b>${esc(q.title)}</b>
      <span class="d" style="margin-left:auto">${fmtDT(q.created_at)}</span></div>
    <div class="small mut" style="margin:6px 0 10px">${dealerName(q.dealers)} · ${esc(q.dealers?.manager_name || '')} ${esc(q.dealers?.phone || '')}${q.orders?.order_no ? ` · 주문 <b>${esc(q.orders.order_no)}</b>` : ''}</div>
    <div class="inq-body">${esc(q.body)}</div>
    <textarea rows="4" placeholder="답변을 입력하세요">${esc(q.answer || '')}</textarea>
    <div class="acts" style="justify-content:flex-start;margin-top:8px">
      <button class="btn sm pri" data-ans>${q.answer ? '답변 수정' : '답변 저장 · 메일 발송'}</button>
      ${q.status !== 'closed' ? '<button class="btn sm ghost" data-close>종료 처리</button>' : ''}
      ${q.answered_at ? `<span class="d">답변 ${fmtDT(q.answered_at)}</span>` : ''}
    </div>
  </div>`).join('')}`;
  $$('[data-f]').forEach(b => b.onclick = () => { A.inqF = b.dataset.f; viewInquiriesAdmin(); });
  $$('.inq-a').forEach(box => {
    const id = +box.dataset.id;
    $('[data-ans]', box).onclick = async () => {
      const answer = $('textarea', box).value.trim();
      if (!answer) return toast('답변을 입력해 주세요');
      try { await api.updInquiry(id, { answer }); await reload(); viewInquiriesAdmin(); toast('답변을 저장했습니다'); }
      catch (e) { toast(errMsg(e), 4000); }
    };
    const c = $('[data-close]', box);
    if (c) c.onclick = async () => {
      try { await api.updInquiry(id, { status: 'closed' }); await reload(); viewInquiriesAdmin(); toast('종료 처리했습니다'); }
      catch (e) { toast(errMsg(e), 4000); }
    };
  });
}

// ---------------------------------------------------------------- 쿠폰
const CP_KIND = { amount: '정액 할인', percent: '정률 할인', free_ship: '무료배송' };
const CP_TARGET = { code: '코드 입력', all: '전체 딜러', assigned: '지정 딜러' };
const cpBenefit = c => c.kind === 'amount' ? `${won(c.value)}원 할인` : c.kind === 'percent' ? `${c.value}% 할인${c.max_discount ? ` (최대 ${won(c.max_discount)}원)` : ''}` : '배송비 무료';
const dayStr = t => t ? new Date(t).toLocaleDateString('sv-SE') : '';

const cpTabs = on => `<div class="filters" style="margin-bottom:18px"><a class="chip ${on === 'c' ? 'on' : ''}" href="#/coupons">쿠폰</a><a class="chip ${on === 'p' ? 'on' : ''}" href="#/coupons/points">포인트</a></div>`;
const PT_KIND = { grant: '지급', deduct: '차감', use: '주문 사용', refund: '취소 환불' };

async function viewPoints() {
  app().innerHTML = '<div class="loading">불러오는 중…</div>';
  let led;
  try { led = await api.points(); }
  catch (e) { app().innerHTML = cpTabs('p') + `<div class="empty">포인트를 불러오지 못했습니다.<br><span class="small">${esc(errMsg(e))}<br>SQL 36번을 실행했는지 확인해 주세요.</span></div>`; return; }
  const dealers = A.dealers.filter(d => !d.is_admin && d.status === 'approved');
  const bal = {}; led.forEach(l => bal[l.dealer_id] = (bal[l.dealer_id] || 0) + l.amount);
  const dn = id => { const d = A.dealers.find(x => x.id === id); return d ? `${esc(d.company)} ${esc(d.branch || '')} <span class="mut">${esc(d.manager_name)}</span>` : '<span class="mut">(삭제된 딜러)</span>'; };
  const sel = A.ptDealer;
  const hist = sel ? led.filter(l => l.dealer_id === sel) : led;
  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Point</div><h1>쿠폰 · 포인트</h1></div>
    <div class="small mut">1P = 1원. 딜러가 주문서에서 쓰면 주문 합계에서 빠지고, 주문이 취소되면 자동으로 돌려줍니다.</div></div>
  ${cpTabs('p')}
  <div class="cp-grid">
    <form id="ptf" class="panel" novalidate>
      <h2>포인트 지급 · 차감</h2>
      <div class="field"><label>구분</label>
        <div class="seg3"><label><input type="radio" name="kind" value="grant" checked> 지급 (+)</label><label><input type="radio" name="kind" value="deduct"> 차감 (−)</label></div></div>
      <div class="field"><label>포인트<em>*</em></label><input name="amount" inputmode="numeric" placeholder="예) 10000"></div>
      <div class="field"><label>사유 <span class="mut" style="font-weight:400">(딜러에게 보여요)</span></label><input name="reason" placeholder="예) 오픈 감사 포인트"></div>
      <div class="field"><label>딜러 선택 (승인된 딜러 ${dealers.length}곳) <button class="btn sm ghost" type="button" id="ptallchk" style="margin-left:6px">전체 선택</button></label>
        <div class="grant-list">${dealers.length ? dealers.map(d => `<label><input type="checkbox" name="dealer" value="${d.id}" ${sel === d.id ? 'checked' : ''}><span style="flex:1">${dn(d.id)}</span><span class="mut small">${won(bal[d.id] || 0)}P</span></label>`).join('') : '<span class="mut small">아직 승인된 딜러가 없습니다.</span>'}</div></div>
      <button class="btn pri" type="submit">적용</button>
    </form>
    <div>
      <div class="tbl-wrap" style="margin-bottom:22px"><table class="tbl">
        <thead><tr><th>딜러</th><th class="n">보유 포인트</th><th></th></tr></thead>
        <tbody>${dealers.map(d => `<tr class="${sel === d.id ? 'sel' : ''}"><td>${dn(d.id)}</td><td class="n"><b>${won(bal[d.id] || 0)}P</b></td>
          <td><button class="btn sm ghost" data-pth="${d.id}">${sel === d.id ? '전체 내역' : '내역'}</button></td></tr>`).join('')}</tbody></table></div>
      <h3 style="margin:0 0 10px">${sel ? '선택한 딜러 내역' : '최근 내역'}</h3>
      <div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>일시</th><th>딜러</th><th>구분</th><th>사유</th><th class="n">포인트</th></tr></thead>
        <tbody>${!hist.length ? '<tr><td colspan="5" class="mut" style="text-align:center;padding:40px">아직 포인트 내역이 없습니다.</td></tr>' : hist.slice(0, 200).map(l => `<tr>
          <td class="d">${fmtDT(l.created_at)}</td><td>${dn(l.dealer_id)}</td><td>${PT_KIND[l.kind] || l.kind}</td><td>${esc(l.reason || '')}</td>
          <td class="n"><b style="${l.amount > 0 ? 'color:var(--acc)' : ''}">${l.amount > 0 ? '+' : '−'}${won(Math.abs(l.amount))}</b></td></tr>`).join('')}</tbody></table></div>
    </div>
  </div>`;
  const f = $('#ptf');
  $('#ptallchk').onclick = () => { const bs = $$('input[name=dealer]', f), all = bs.every(b => b.checked); bs.forEach(b => b.checked = !all); };
  $$('[data-pth]').forEach(b => b.onclick = () => { A.ptDealer = A.ptDealer === b.dataset.pth ? null : b.dataset.pth; viewPoints(); });
  f.amount.oninput = () => { const v = f.amount.value.replace(/[^\d]/g, ''); f.amount.value = v ? won(+v) : ''; };
  f.onsubmit = async e => {
    e.preventDefault();
    const kind = f.kind.value, amt = +(f.amount.value.replace(/[^\d]/g, '') || 0), reason = f.reason.value.trim();
    const ids = $$('input[name=dealer]:checked', f).map(x => x.value);
    if (!amt) return toast('포인트를 입력해 주세요');
    if (!ids.length) return toast('딜러를 한 곳 이상 골라 주세요');
    if (kind === 'deduct') { const over = ids.filter(id => (bal[id] || 0) < amt); if (over.length) return toast(`보유 포인트보다 많이 차감할 수 없습니다 (${over.length}곳)`, 4000); }
    if (!await ask(`${ids.length}곳에 ${won(amt)}P ${kind === 'grant' ? '지급' : '차감'}할까요?`, { ok: kind === 'grant' ? '지급' : '차감', danger: kind === 'deduct' })) return;
    try {
      await api.addPoints(ids.map(id => ({ dealer_id: id, amount: kind === 'grant' ? amt : -amt, kind, reason: reason || (kind === 'grant' ? '포인트 지급' : '포인트 차감') })));
      toast(`${ids.length}곳에 ${won(amt)}P ${kind === 'grant' ? '지급' : '차감'}했습니다`); viewPoints();
    } catch (err) { toast(errMsg(err), 4000); }
  };
}

function viewCoupons() {
  const ed = A.editCoupon ? A.coupons.find(c => c.id === A.editCoupon) : null;
  const used = id => A.orders.filter(o => o.coupon_id === id && o.status !== 'cancelled').length;
  const dealers = A.dealers.filter(d => !d.is_admin && d.status === 'approved');
  const granted = new Set((ed?.coupon_grants || []).map(g => g.dealer_id));
  const f0 = ed || { kind: 'amount', target: 'code', once_per_dealer: true, first_order_only: false, active: true, min_order: 0 };
  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Coupon · ${A.coupons.length}</div><h1>쿠폰 · 포인트</h1></div>
    <div class="small mut">쿠폰 할인은 수량 할인이 적용된 상품 금액에서 추가로 빠집니다.</div></div>
  ${cpTabs('c')}
  <div class="cp-grid">
    <form id="cf" class="panel" novalidate>
      <h2>${ed ? '쿠폰 수정' : '새 쿠폰'}</h2>
      <div class="field"><label>쿠폰 이름<em>*</em></label><input name="name" value="${esc(f0.name)}" placeholder="예) 첫 구매 10% 할인"></div>
      <div class="field"><label>혜택 종류</label>
        <div class="seg3">${Object.entries(CP_KIND).map(([k, l]) => `<label><input type="radio" name="kind" value="${k}" ${f0.kind === k ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
      <div class="grid2">
        <div class="field" data-for="amount percent"><label id="vlabel">할인 금액 (원)</label><input name="value" inputmode="numeric" value="${f0.value ?? ''}"></div>
        <div class="field" data-for="percent"><label>최대 할인 금액 (원)</label><input name="max_discount" inputmode="numeric" value="${f0.max_discount ?? ''}" placeholder="비우면 제한 없음"></div>
      </div>
      <div class="field"><label>최소 주문 금액 (원)</label><input name="min_order" inputmode="numeric" value="${f0.min_order || ''}" placeholder="비우면 금액 제한 없음"><span class="hint">수량 할인 적용 후 상품 금액 기준</span></div>
      <div class="field"><label>사용 방법</label>
        <div class="seg3">${Object.entries(CP_TARGET).map(([k, l]) => `<label><input type="radio" name="target" value="${k}" ${f0.target === k ? 'checked' : ''}> ${l}</label>`).join('')}</div>
        <span class="hint" id="thint"></span></div>
      <div class="field" data-tfor="code all assigned"><label id="clabel">쿠폰 코드</label><input name="code" value="${esc(f0.code)}" placeholder="예) WELCOME10" style="text-transform:uppercase"></div>
      <div class="field" data-tfor="assigned"><label>지급할 딜러 (승인된 딜러 ${dealers.length}곳)</label>
        <div class="grant-list">${dealers.length ? dealers.map(d => `<label><input type="checkbox" name="grant" value="${d.id}" ${granted.has(d.id) ? 'checked' : ''}> ${esc(d.company)} ${esc(d.branch || '')} <span class="mut">${esc(d.manager_name)}</span></label>`).join('') : '<span class="mut small">아직 승인된 딜러가 없습니다.</span>'}</div></div>
      <div class="grid2">
        <div class="field"><label>시작일</label><input type="date" name="starts_at" value="${dayStr(f0.starts_at)}"></div>
        <div class="field"><label>종료일</label><input type="date" name="ends_at" value="${dayStr(f0.ends_at)}"></div>
      </div>
      <label class="check"><input type="checkbox" name="once_per_dealer" ${f0.once_per_dealer ? 'checked' : ''}> <span>딜러당 1회만 사용</span></label>
      <label class="check"><input type="checkbox" name="first_order_only" ${f0.first_order_only ? 'checked' : ''}> <span><b>첫 구매 전용</b> — 주문한 적 없는 딜러만 사용</span></label>
      <div style="display:flex;gap:8px"><button class="btn pri" type="submit">${ed ? '수정 저장' : '쿠폰 만들기'}</button>${ed ? '<button class="btn ghost" type="button" id="cpcancel">취소</button>' : ''}</div>
    </form>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>쿠폰</th><th>혜택 · 조건</th><th>사용 방법</th><th>기간</th><th class="n">사용</th><th>상태</th><th></th></tr></thead>
      <tbody>${!A.coupons.length ? '<tr><td colspan="7" class="mut" style="text-align:center;padding:40px">아직 만든 쿠폰이 없습니다.</td></tr>' : A.coupons.map(c => {
        const n = used(c.id), expired = c.ends_at && new Date(c.ends_at) < new Date();
        return `<tr class="${c.active && !expired ? '' : 'off'}">
          <td><b>${esc(c.name)}</b>${c.code ? `<div class="d"><span class="cp-code">${esc(c.code)}</span></div>` : ''}</td>
          <td>${cpBenefit(c)}<div class="d">${c.min_order ? `${won(c.min_order)}원 이상` : '금액 제한 없음'}${c.first_order_only ? ' · 첫 구매' : ''}${c.once_per_dealer ? ' · 1회' : ''}</div></td>
          <td>${CP_TARGET[c.target]}${c.target === 'assigned' ? `<div class="d">${(c.coupon_grants || []).length}곳</div>` : ''}</td>
          <td class="d">${c.starts_at || c.ends_at ? `${dayStr(c.starts_at) || '~'} ~ ${dayStr(c.ends_at) || ''}` : '상시'}</td>
          <td class="n">${n}회</td>
          <td>${expired ? '<span class="badge st-cancelled">기간 종료</span>' : c.active ? '<span class="badge st-paid">사용 중</span>' : '<span class="badge st-cancelled">중지</span>'}</td>
          <td><div class="acts">
            <button class="btn sm ghost" data-ced="${c.id}">수정</button>
            <button class="btn sm ghost" data-cact="${c.id}">${c.active ? '중지' : '재개'}</button>
            ${n ? '' : `<button class="btn sm ghost del-btn" data-cdel="${c.id}">삭제</button>`}
          </div></td></tr>`;
      }).join('')}</tbody></table></div>
  </div>`;

  const f = $('#cf');
  const sync = () => {
    const k = f.kind.value, t = f.target.value;
    $$('[data-for]', f).forEach(el => el.style.display = el.dataset.for.split(' ').includes(k) ? '' : 'none');
    $$('[data-tfor]', f).forEach(el => el.style.display = el.dataset.tfor.split(' ').includes(t) ? '' : 'none');
    $('#vlabel').textContent = k === 'percent' ? '할인율 (%)' : '할인 금액 (원)';
    $('#clabel').innerHTML = t === 'code' ? '쿠폰 코드<em>*</em>' : '쿠폰 코드 <span class="mut" style="font-weight:400">(선택 · 코드로도 입력 가능)</span>';
    $('#thint').textContent = { code: '코드를 아는 딜러가 주문서에 직접 입력해서 사용합니다. 카톡·공지로 코드를 알려 주세요.',
      all: '승인된 모든 딜러의 주문서 쿠폰 목록에 자동으로 표시됩니다.', assigned: '아래에서 고른 딜러의 주문서 쿠폰 목록에만 표시됩니다.' }[t];
  };
  $$('input[name=kind], input[name=target]', f).forEach(r => r.onchange = sync);
  sync();
  f.onsubmit = async e => {
    e.preventDefault();
    const num = k => { const v = (f[k].value || '').replace(/[^\d]/g, ''); return v === '' ? null : +v; };
    const kind = f.kind.value, target = f.target.value, code = f.code.value.trim().toUpperCase() || null;
    if (!f.name.value.trim()) return toast('쿠폰 이름을 입력해 주세요');
    if (kind !== 'free_ship' && !num('value')) return toast(kind === 'percent' ? '할인율을 입력해 주세요' : '할인 금액을 입력해 주세요');
    if (kind === 'percent' && num('value') >= 100) return toast('할인율은 100% 미만이어야 합니다');
    if (target === 'code' && !code) return toast('코드 입력 방식은 쿠폰 코드가 필요합니다');
    if (code && A.coupons.some(c => c.code === code && c.id !== A.editCoupon)) return toast('이미 있는 쿠폰 코드입니다');
    const grants = target === 'assigned' ? $$('input[name=grant]:checked', f).map(x => x.value) : [];
    if (target === 'assigned' && !grants.length) return toast('지급할 딜러를 한 곳 이상 골라 주세요');
    const sd = f.starts_at.value, edd = f.ends_at.value;
    const patch = {
      name: f.name.value.trim(), code, kind, value: kind === 'free_ship' ? 0 : num('value'),
      max_discount: kind === 'percent' ? (num('max_discount') || null) : null, min_order: num('min_order') || 0, target,
      once_per_dealer: f.once_per_dealer.checked, first_order_only: f.first_order_only.checked,
      starts_at: sd ? new Date(sd + 'T00:00:00+09:00').toISOString() : null,
      ends_at: edd ? new Date(edd + 'T23:59:59+09:00').toISOString() : null,
    };
    if (!A.editCoupon) patch.active = true;
    try { await api.saveCoupon(A.editCoupon, patch, grants); toast(A.editCoupon ? '쿠폰을 수정했습니다' : '쿠폰을 만들었습니다'); A.editCoupon = null; await reload(); viewCoupons(); }
    catch (err) { toast(/duplicate|unique/i.test(err.message || '') ? '이미 있는 쿠폰 코드입니다' : errMsg(err), 4000); }
  };
  $('#cpcancel') && ($('#cpcancel').onclick = () => { A.editCoupon = null; viewCoupons(); });
  $$('[data-ced]').forEach(b => b.onclick = () => { A.editCoupon = +b.dataset.ced; viewCoupons(); window.scrollTo(0, 0); });
  $$('[data-cact]').forEach(b => b.onclick = async () => {
    const c = A.coupons.find(x => x.id === +b.dataset.cact);
    try { await api.saveCoupon(c.id, { active: !c.active }); await reload(); viewCoupons(); toast(c.active ? '쿠폰을 중지했습니다' : '쿠폰을 다시 사용합니다'); }
    catch (e) { toast(errMsg(e), 4000); }
  });
  $$('[data-cdel]').forEach(b => b.onclick = async () => {
    const c = A.coupons.find(x => x.id === +b.dataset.cdel);
    if (!await ask(`'${c.name}' 쿠폰을 삭제할까요?`, { ok: '삭제', danger: true })) return;
    try { await api.delCoupon(c.id); await reload(); viewCoupons(); toast('쿠폰을 삭제했습니다'); }
    catch (e) { toast(errMsg(e), 4000); }
  });
}

// ---------------------------------------------------------------- 상품 문구 수정
// 딜러 정보 수정 (딜러사명·지점명·사업자번호는 딜러가 직접 못 바꿔서 1:1 문의로 요청받아 여기서 변경)
// ---------------------------------------------------------------- 메인 배너
async function viewBanners() {
  app().innerHTML = '<div class="loading">불러오는 중…</div>';
  let list;
  try { list = await api.banners(); }
  catch (e) { app().innerHTML = `<div class="empty">배너를 불러오지 못했습니다.<br><span class="small">${esc(errMsg(e))}<br>SQL 35번을 실행했는지 확인해 주세요.</span></div>`; return; }
  const prodOpts = sel => `<option value="">누르면 이동 안 함</option><option value="#/products" ${sel === '#/products' ? 'selected' : ''}>전체 상품 목록 (홈 상품 목록으로 내려감)</option>${A.products.map(p => `<option value="#/p/${p.id}" ${sel === '#/p/' + p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}`;
  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Banner · ${list.length}</div><h1>메인 배너</h1></div>
    <div class="small mut">딜러 첫 화면 맨 위에서 5초마다 넘어가요. 켜진 배너가 없으면 배너 자리가 사라져요.</div></div>
  <form id="bf" class="panel bn-new" novalidate>
    <h2>새 배너 올리기</h2>
    <p class="small mut" style="margin:-6px 0 14px">PC용 <b>1200 × 400px</b> (3:1) · 휴대폰용 <b>800 × 400px</b> (2:1) · JPG · 500KB 이하. 휴대폰용을 안 올리면 PC 이미지의 양옆을 잘라서 보여줘요.</p>
    <div class="grid2">
      <div class="field"><label>PC 이미지<em>*</em> <span class="mut">1200×400</span></label><input type="file" name="file" accept="image/*"></div>
      <div class="field"><label>휴대폰 이미지 <span class="mut">800×400 · 선택</span></label><input type="file" name="mfile" accept="image/*"></div>
    </div>
    ${A.brands.length ? `<div class="field"><label>어느 브랜드 홈에 보일까요?</label><select name="brand">${A.brands.map(b => `<option>${esc(b.name)}</option>`).join('')}</select></div>` : ''}
    <div class="field"><label>관리용 이름</label><input name="title" placeholder="예) 정식 오픈 배너"></div>
    <div class="field"><label>누르면 이동할 상품</label><select name="link">${prodOpts('')}</select></div>
    <div class="bn-preview" id="bnprev"></div><div class="bn-preview m" id="bnprevm"></div>
    <button class="btn pri" type="submit">배너 올리기</button>
  </form>
  <div class="bn-list">${!list.length ? '<div class="empty">아직 배너가 없습니다.</div>' : list.map((b, i) => `
    <div class="bn-item ${b.active ? '' : 'off'}" data-bid="${b.id}">
      <div class="bn-imgs"><img src="${esc(b.image_url)}" alt=""><span class="bn-m">${b.image_mobile_url ? `<img src="${esc(b.image_mobile_url)}" alt="">` : '<i>휴대폰용 없음</i>'}</span></div>
      <div class="bn-meta">
        <b>${A.brands.length > 1 ? brandTag(b.brand || '지커') : ''}${esc(b.title || '(이름 없음)')}</b>
        <label class="small bn-mup">휴대폰 이미지 ${b.image_mobile_url ? '바꾸기' : '올리기'} <input type="file" accept="image/*" data-bmup></label>
        <select data-blink>${prodOpts(b.link || '')}</select>
        <div class="acts">
          <button class="btn sm ghost" data-bmv="-1" ${i === 0 ? 'disabled' : ''}>▲ 앞으로</button>
          <button class="btn sm ghost" data-bmv="1" ${i === list.length - 1 ? 'disabled' : ''}>▼ 뒤로</button>
          <button class="btn sm ghost" data-bact>${b.active ? '끄기' : '켜기'}</button>
          <button class="btn sm ghost del-btn" data-bdel>삭제</button>
        </div>
      </div>
      <span class="badge ${b.active ? 'st-paid' : 'st-cancelled'}">${b.active ? '노출 중' : '꺼짐'}</span>
    </div>`).join('')}</div>`;
  const f = $('#bf');
  f.file.onchange = () => { const x = f.file.files[0]; $('#bnprev').innerHTML = x ? `<img src="${URL.createObjectURL(x)}" alt="">` : ''; };
  f.mfile.onchange = () => { const x = f.mfile.files[0]; $('#bnprevm').innerHTML = x ? `<img src="${URL.createObjectURL(x)}" alt="">` : ''; };
  f.onsubmit = async e => {
    e.preventDefault();
    const file = f.file.files[0];
    if (!file) return toast('이미지를 골라 주세요');
    const mfile = f.mfile.files[0];
    if (file.size > 3 * 1024 * 1024 || (mfile && mfile.size > 3 * 1024 * 1024)) return toast('이미지가 너무 커요 (3MB 이하로 줄여 주세요)');
    const btn = f.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = '올리는 중…';
    try {
      const url = await api.uploadBanner(file), murl = mfile ? await api.uploadBanner(mfile) : null;
      await api.saveBanner(null, { image_url: url, image_mobile_url: murl, title: f.title.value.trim() || null, link: f.link.value || null, ...(f.brand ? { brand: f.brand.value } : {}), sort: list.length ? Math.max(...list.map(x => x.sort || 0)) + 1 : 0 });
      toast('배너를 올렸습니다'); viewBanners();
    } catch (err) { toast(errMsg(err), 5000); btn.disabled = false; btn.textContent = '배너 올리기'; }
  };
  $$('.bn-item').forEach(row => {
    const b = list.find(x => x.id === +row.dataset.bid), i = list.indexOf(b);
    const save = async (patch, msg) => { try { await api.saveBanner(b.id, patch); toast(msg); viewBanners(); } catch (e) { toast(errMsg(e), 4000); } };
    $('[data-blink]', row).onchange = e => save({ link: e.target.value || null }, '이동할 상품을 바꿨습니다');
    $('[data-bmup]', row).onchange = async e => {
      const x = e.target.files[0]; if (!x) return;
      try { const u = await api.uploadBanner(x); await api.saveBanner(b.id, { image_mobile_url: u }); toast('휴대폰 이미지를 올렸습니다'); viewBanners(); }
      catch (err) { toast(errMsg(err), 4000); }
    };
    $('[data-bact]', row).onclick = () => save({ active: !b.active }, b.active ? '배너를 껐습니다' : '배너를 켰습니다');
    $$('[data-bmv]', row).forEach(m => m.onclick = async () => {
      const o = list[i + +m.dataset.bmv]; if (!o) return;
      try { await api.saveBanner(b.id, { sort: o.sort ?? i + +m.dataset.bmv }); await api.saveBanner(o.id, { sort: b.sort ?? i }); if ((b.sort ?? 0) === (o.sort ?? 0)) { await api.saveBanner(b.id, { sort: i + +m.dataset.bmv }); await api.saveBanner(o.id, { sort: i }); } viewBanners(); }
      catch (e) { toast(errMsg(e), 4000); }
    });
    $('[data-bdel]', row).onclick = async () => {
      if (!await ask('이 배너를 삭제할까요?', { ok: '삭제', danger: true })) return;
      try { await api.delBanner(b); toast('배너를 삭제했습니다'); viewBanners(); } catch (e) { toast(errMsg(e), 4000); }
    };
  });
}

// ---------------------------------------------------------------- 공동구매 (주문 수입): 상품별로 모인 수량 → 확정 → 발주
const GB_ST = { requested: '모집 중', quoted: '확정 · 입금 대기', ordered: '입금 확인 · 발주', done: '발송 완료', cancelled: '취소' };
function viewGroupbuy() {
  const list = A.products.filter(p => p.preorder || A.pre.some(r => r.product_id === p.id));
  const sum = l => l.reduce((a, r) => a + r.qty, 0), open = r => r.status === 'requested' || r.status === 'quoted';
  const dealer = id => A.dealers.find(d => d.id === id);
  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Group buy</div><h1>공동구매</h1></div>
    <button class="btn sm ghost" id="gbre">새로고침</button></div>
  <p class="small mut" style="margin:-12px 0 18px">목표가 모이면 [문의]에서 신청 건에 확정 가격·입금 계좌를 답변해 주세요(딜러에게 메일 발송). 상태를 '입금 확인 · 발주'로 바꾸면 다음 회차가 0부터 다시 모입니다.</p>
  ${!list.length ? '<div class="empty">공동구매 상품이 없습니다.<br><span class="small">재고·가격에서 상품의 [공동구매]를 켜면 여기에 나옵니다.</span></div>' : list.map(p => {
    const rs = A.pre.filter(r => r.product_id === p.id), now = rs.filter(open), u = p.preorder_unit === 'people' ? '명' : '개', ppl = new Set(now.map(r => r.dealer_id)).size, n = u === '개' ? sum(now) : ppl, min = p.preorder_min || 30;
    const opts = [...new Set(now.map(r => r.option_name))].map(o => [o, sum(now.filter(r => r.option_name === o))]).sort((a, b) => b[1] - a[1]);
    return `
  <section class="panel gba" data-gp="${p.id}">
    <div class="rs-head"><h2>${esc(p.name)}</h2><label class="small">목표 <input class="num" data-gmin value="${min}" inputmode="numeric" style="width:64px"> <select data-gunit><option value="people" ${u === '명' ? 'selected' : ''}>명 참여</option><option value="qty" ${u === '개' ? 'selected' : ''}>개 신청</option></select></label></div>
    <div class="gba-sum ${n >= min ? 'ok' : ''}"><b>${won(n)}</b> / ${won(min)}${u} ${n >= min ? '· 목표 달성' : `· ${won(min - n)}${u} 남음`} <span class="mut">· 참여 ${ppl}명 · 총 ${won(sum(now))}개 · 예상 ${won(now.reduce((a, r) => a + r.qty * r.unit_price, 0))}원</span></div>
    ${opts.length ? `<div class="gba-opts">${opts.map(([o, q]) => `<span>${esc(o)} <b>${won(q)}개</b></span>`).join('')}</div>` : ''}
    ${rs.length ? `<table class="tbl act-tbl"><thead><tr><th>딜러</th><th>담당자 · 연락처</th><th>옵션</th><th class="n">수량</th><th>요청 사항</th><th>신청</th><th>상태</th></tr></thead><tbody>
      ${rs.map(r => { const d = dealer(r.dealer_id); return `<tr class="${open(r) ? '' : 'rs-done'}"><td>${dealerName(d)}</td><td>${esc(d?.manager_name || '')} <span class="mut small">${esc(d?.phone || '')}</span></td><td>${esc(r.option_name)}</td><td class="n">${won(r.qty)}</td><td class="small">${esc(r.memo || '')}</td><td class="small">${fmtDT(r.created_at)}</td>
        <td><select data-gst="${r.id}">${Object.entries(GB_ST).map(([k, l]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${l}</option>`).join('')}</select></td></tr>`; }).join('')}
    </tbody></table>` : '<div class="mut small">아직 신청이 없습니다.</div>'}
  </section>`; }).join('')}`;
  $('#gbre').onclick = async () => { await reload(); viewGroupbuy(); };
  $$('[data-gst]').forEach(s => s.onchange = async () => {
    try { await api.updPreorders([+s.dataset.gst], s.value); toast('상태를 바꿨습니다'); } catch (e) { toast(errMsg(e), 4000); }
    await reload(); viewGroupbuy();
  });
  $$('[data-gunit]').forEach(s => s.onchange = async () => {
    try { await api.updProduct(+s.closest('[data-gp]').dataset.gp, { preorder_unit: s.value }); toast('목표 기준을 바꿨습니다'); } catch (e) { toast(errMsg(e), 4000); }
    await reload(); viewGroupbuy();
  });
  $$('[data-gmin]').forEach(i => i.onchange = async () => {
    const v = parseInt(i.value.replace(/[^\d]/g, '')), pid = +i.closest('[data-gp]').dataset.gp;
    if (!v) return viewGroupbuy();
    try { await api.updProduct(pid, { preorder_min: v }); toast('목표를 바꿨습니다'); } catch (e) { toast(errMsg(e), 4000); }
    await reload(); viewGroupbuy();
  });
}

// ---------------------------------------------------------------- 딜러 활동 (장바구니 · 상품 조회)
async function viewActivity(force) {
  if (!A.act || force) {
    app().innerHTML = '<div class="loading">불러오는 중…</div>';
    try { A.act = await api.activity(); }
    catch (e) { app().innerHTML = `<div class="empty">딜러 활동을 불러오지 못했습니다.<br><span class="small">${esc(errMsg(e))}<br>SQL 32번을 실행했는지 확인해 주세요.</span></div>`; return; }
  }
  const days = A.actDays || 7, since = Date.now() - days * 864e5;
  const views = A.act.views.filter(v => new Date(v.viewed_at).getTime() >= since);
  const prod = id => A.products.find(p => p.id === id);
  const vari = id => A.variants.find(v => v.id === id);
  const ago = t => { const m = Math.round((Date.now() - new Date(t)) / 6e4); return m < 60 ? `${Math.max(m, 1)}분 전` : m < 1440 ? `${Math.round(m / 60)}시간 전` : `${Math.round(m / 1440)}일 전`; };
  const cartLines = c => (c?.items || []).flatMap(it => it.kit_id ? (it.picks || []).map(id => ({ variant_id: id, qty: it.qty })) : [it]).map(it => { const v = vari(it.variant_id), p = v && prod(v.product_id); return v && p ? { p, v, qty: it.qty, amt: v.price * it.qty } : null; }).filter(Boolean);
  const carts = A.act.carts.filter(c => cartLines(c).length);
  const restock = A.act.restock || [];
  const dealer = id => A.dealers.find(d => d.id === id);
  // 입고 알림 신청: 상품별로 묶기 (필터: 전체 / 특정 상품)
  const rsProducts = [...new Set(restock.map(q => q.product_id))].map(prod).filter(Boolean);
  const rsFilter = rsProducts.some(p => p.id === A.rsFilter) ? A.rsFilter : 0;
  const rsRows = restock.filter(q => !rsFilter || q.product_id === rsFilter).map(q => ({ q, p: prod(q.product_id), d: dealer(q.dealer_id) })).filter(x => x.p && x.d);
  const rsWaiting = rsRows.filter(x => !x.q.notified_at);
  const stockOf = pid => A.variants.filter(v => v.product_id === pid).reduce((a, v) => a + v.stock, 0);

  // 상품별: 조회수 · 본 딜러 수 · 비회원 조회 · 장바구니 담은 딜러/수량
  const ps = A.products.map(p => {
    const pv = views.filter(v => v.product_id === p.id);
    const inCart = carts.map(c => cartLines(c).filter(l => l.p.id === p.id)).filter(ls => ls.length);
    return { p, n: pv.length, dealers: new Set(pv.filter(v => v.dealer_id).map(v => v.dealer_id)).size, guest: pv.filter(v => !v.dealer_id).length,
      cartDealers: inCart.length, cartQty: inCart.flat().reduce((a, l) => a + l.qty, 0) };
  }).filter(x => x.n || x.cartDealers).sort((a, b) => b.n - a.n || b.cartQty - a.cartQty);

  // 딜러별
  const rows = A.dealers.filter(d => d.status === 'approved').map(d => {
    const dv = views.filter(v => v.dealer_id === d.id);
    const cart = A.act.carts.find(c => c.dealer_id === d.id), lines = cartLines(cart);
    const byP = {};
    dv.forEach(v => { byP[v.product_id] = byP[v.product_id] || { n: 0, last: v.viewed_at }; byP[v.product_id].n++; if (v.viewed_at > byP[v.product_id].last) byP[v.product_id].last = v.viewed_at; });
    const top = Object.entries(byP).map(([pid, x]) => ({ p: prod(+pid), ...x })).filter(x => x.p).sort((a, b) => b.n - a.n);
    const last = [dv[0]?.viewed_at, lines.length ? cart.updated_at : null].filter(Boolean).sort().pop();
    const orders = A.orders.filter(o => o.dealer_id === d.id && o.status !== 'cancelled').length;
    const asks = restock.filter(q => q.dealer_id === d.id).map(q => ({ ...q, p: prod(q.product_id) })).filter(q => q.p);
    return { d, views: dv.length, top, lines, cart, amt: lines.reduce((a, l) => a + l.amt, 0), last, orders, asks };
  }).sort((a, b) => (b.lines.length ? 1 : 0) - (a.lines.length ? 1 : 0) || b.amt - a.amt || b.views - a.views);
  const guestViews = views.filter(v => !v.dealer_id).length;

  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Activity</div><h1>딜러 활동</h1></div>
    <div class="row-btns">
      <div class="seg-days">${[7, 30].map(n => `<button class="${n === days ? 'on' : ''}" data-days="${n}">최근 ${n}일</button>`).join('')}</div>
      <button class="btn sm ghost" id="actre">새로고침</button>
    </div></div>
  <p class="small mut" style="margin:-12px 0 18px">상품 조회는 같은 사람이 같은 상품을 10분 안에 다시 열면 한 번으로 셉니다. 장바구니는 딜러가 지금 담아 둔 상태입니다.</p>

  <div class="act-grid">
    <section class="panel"><h2>많이 본 상품 <span class="mut small">최근 ${days}일 · 비회원 조회 ${guestViews}회</span></h2>
      ${ps.filter(x => x.n).length ? `<table class="tbl act-tbl"><thead><tr><th>상품</th><th class="n">조회</th><th class="n">본 딜러</th><th class="n">비회원</th></tr></thead><tbody>
        ${ps.filter(x => x.n).map(x => `<tr><td>${esc(x.p.name)}</td><td class="n">${x.n}</td><td class="n">${x.dealers}명</td><td class="n">${x.guest}</td></tr>`).join('')}
      </tbody></table>` : '<div class="mut small">아직 조회 기록이 없습니다.</div>'}
    </section>
    <section class="panel"><h2>장바구니에 담긴 상품 <span class="mut small">현재</span></h2>
      ${ps.filter(x => x.cartDealers).length ? `<table class="tbl act-tbl"><thead><tr><th>상품</th><th class="n">담은 딜러</th><th class="n">수량 합계</th></tr></thead><tbody>
        ${ps.filter(x => x.cartDealers).sort((a, b) => b.cartQty - a.cartQty).map(x => `<tr><td>${esc(x.p.name)}</td><td class="n">${x.cartDealers}명</td><td class="n">${won(x.cartQty)}개</td></tr>`).join('')}
      </tbody></table>` : '<div class="mut small">장바구니에 담긴 상품이 없습니다.</div>'}
    </section>
  </div>

  <section class="panel rs-panel">
    <div class="rs-head">
      <h2>입고 알림 신청 <span class="mut small">대기 ${restock.filter(q => !q.notified_at).length}건 · 전체 ${restock.length}건</span></h2>
      <div class="row-btns">
        <select id="rsfilter"><option value="0">전체 상품</option>${rsProducts.map(p => `<option value="${p.id}" ${p.id === rsFilter ? 'selected' : ''}>${esc(p.name)} (${restock.filter(q => q.product_id === p.id && !q.notified_at).length}명 대기)</option>`).join('')}</select>
        <button class="btn sm ghost" id="rscopy" ${rsWaiting.length ? '' : 'disabled'}>이메일 복사</button>
        <button class="btn sm ghost" id="rsphone" ${rsWaiting.length ? '' : 'disabled'}>전화번호 복사</button>
        ${rsFilter ? `<button class="btn sm pri" id="rssend" ${rsWaiting.length ? '' : 'disabled'}>입고 안내 메일 보내기 (${rsWaiting.length}명)</button>` : ''}
      </div>
    </div>
    ${rsFilter ? `<p class="small ${stockOf(rsFilter) ? 'mut' : ''}" style="margin:0 0 10px;${stockOf(rsFilter) ? '' : 'color:var(--bad)'}">${stockOf(rsFilter) ? `현재 재고 ${won(stockOf(rsFilter))}개 · 메일을 보내면 딜러가 바로 주문할 수 있어요.` : '아직 재고가 0이에요. 재고·가격에서 재고를 먼저 넣은 뒤 메일을 보내세요.'}</p>` : '<p class="small mut" style="margin:0 0 10px">상품을 고르면 그 상품을 기다리는 딜러에게 입고 안내 메일을 한 번에 보낼 수 있어요. 복사 버튼은 아직 안내하지 않은(대기) 딜러만 복사합니다.</p>'}
    ${rsRows.length ? `<table class="tbl act-tbl"><thead><tr><th>상품</th><th>딜러</th><th>담당자 · 연락처</th><th>이메일</th><th>신청</th><th>상태</th></tr></thead><tbody>
      ${rsRows.map(x => `<tr class="${x.q.notified_at ? 'rs-done' : ''}"><td>${esc(x.p.name)}${x.p.arrival ? ` <span class="mut small">${esc(x.p.arrival)}</span>` : ''}</td><td>${esc(x.d.company)} ${esc(x.d.branch || '')}</td><td>${esc(x.d.manager_name)} <span class="mut small">${esc(x.d.phone || '')}</span></td><td class="small">${esc(x.d.email)}</td><td class="small">${ago(x.q.created_at)}</td><td>${x.q.notified_at ? `<span class="badge st-paid">안내함 · ${fmtDT(x.q.notified_at).slice(5, 10)}</span>` : '<span class="badge st-pending_payment">대기</span>'}</td></tr>`).join('')}
    </tbody></table>` : '<div class="mut small">아직 입고 알림 신청이 없습니다.</div>'}
  </section>

  <h2 style="margin:30px 0 12px">딜러별 <span class="mut small" style="font-weight:400">승인된 딜러 ${rows.length}명 · 장바구니 담은 딜러 ${rows.filter(r => r.lines.length).length}명</span></h2>
  <div class="act-list">
  ${rows.map(r => `
    <details class="act-d ${r.lines.length || r.views ? '' : 'idle'}">
      <summary>
        <div class="who"><b>${esc(r.d.company)} ${esc(r.d.branch || '')}</b><span>${esc(r.d.manager_name)}${r.d.position ? ' ' + esc(r.d.position) : ''} · ${esc(r.d.phone || '')}</span></div>
        <div class="st"><small>상품 조회</small><b>${r.views}</b></div>
        <div class="st"><small>장바구니</small><b class="${r.lines.length ? 'hl' : ''}">${r.lines.length ? `${r.lines.length}품목 · ${won(r.amt)}원` : '-'}</b></div>
        <div class="st"><small>입고 알림</small><b class="${r.asks.some(q => !q.notified_at) ? 'hl' : ''}">${r.asks.length ? `${r.asks.length}건` : '-'}</b></div>
        <div class="st"><small>주문</small><b>${r.orders}건</b></div>
        <div class="st"><small>최근 활동</small><b>${r.last ? ago(r.last) : '-'}</b></div>
      </summary>
      <div class="act-body">
        <div><h4>많이 본 상품 (최근 ${days}일)</h4>${r.top.length ? `<ul>${r.top.map(x => `<li><span>${esc(x.p.name)}</span><span class="mut">${x.n}회 · ${ago(x.last)}</span></li>`).join('')}</ul>` : '<div class="mut small">조회 기록 없음</div>'}</div>
        ${r.asks.length ? `<div class="full"><h4>입고 알림 신청</h4><ul>${r.asks.map(q => `<li><span>${esc(q.p.name)}${q.p.arrival ? ` <span class="mut">· ${esc(q.p.arrival)}</span>` : ''}</span><span class="mut">${q.notified_at ? '안내함' : '대기'} · ${ago(q.created_at)} 신청</span></li>`).join('')}</ul></div>` : ''}
        <div><h4>장바구니 ${r.lines.length ? `<span class="mut small">${ago(r.cart.updated_at)} 수정</span>` : ''}</h4>${r.lines.length ? `<ul>${r.lines.map(l => `<li><span>${esc(l.p.name)} <span class="mut">· ${esc(l.v.option_name)}</span></span><span>${won(l.qty)}개 · ${won(l.amt)}원</span></li>`).join('')}<li class="sum"><span>합계 (할인 전 공급가)</span><b>${won(r.amt)}원</b></li></ul>` : '<div class="mut small">비어 있음</div>'}</div>
      </div>
    </details>`).join('')}
  </div>`;
  $$('[data-days]').forEach(b => b.onclick = () => { A.actDays = +b.dataset.days; viewActivity(); });
  $('#actre').onclick = () => viewActivity(true);
  $('#rsfilter').onchange = e => { A.rsFilter = +e.target.value; viewActivity(); };
  const copyList = async (vals, what) => {
    const list = [...new Set(vals.filter(Boolean))];
    try { await navigator.clipboard.writeText(list.join(', ')); toast(`${what} ${list.length}개를 복사했습니다`); }
    catch (e) { prompt(`${what} (복사해서 쓰세요)`, list.join(', ')); }
  };
  $('#rscopy').onclick = () => copyList(rsWaiting.map(x => x.d.email), '이메일');
  $('#rsphone').onclick = () => copyList(rsWaiting.map(x => x.d.phone), '전화번호');
  if ($('#rssend')) $('#rssend').onclick = async () => {
    const p = prod(rsFilter);
    if (!await ask(`'${p.name}' 입고 안내 메일을 ${rsWaiting.length}명에게 보낼까요?\n보낸 뒤에는 '안내함'으로 바뀌고 다시 보내지 않습니다.`, { ok: '메일 보내기' })) return;
    try { const n = await api.notifyRestock(rsFilter); toast(`${n}명에게 입고 안내 메일을 보냈습니다`); viewActivity(true); }
    catch (e) { toast(errMsg(e), 4000); }
  };
}

function editDealer(id) {
  const d = A.dealers.find(x => x.id === id);
  const ov = document.createElement('div');
  ov.className = 'ask-ov';
  ov.innerHTML = `<form class="ask pedit" novalidate>
    <h2 style="margin-top:0">${esc(d.company)} · 정보 수정</h2>
    <div class="grid2">
      ${A.brands.length ? `<div class="field" style="grid-column:1/-1"><label>취급 브랜드 <span class="mut">(여러 개면 쉼표로)</span></label><input name="brands" value="${esc(dBrands(d).join(', '))}"></div>` : ''}
      <div class="field"><label>딜러사명</label><input name="company" value="${esc(d.company)}"></div>
      <div class="field"><label>지점명</label><input name="branch" value="${esc(d.branch)}"></div>
      <div class="field"><label>담당자 성함</label><input name="manager_name" value="${esc(d.manager_name)}"></div>
      <div class="field"><label>직급/직책</label><input name="position" value="${esc(d.position)}"></div>
      <div class="field"><label>휴대폰</label><input name="phone" value="${esc(d.phone)}"></div>
      <div class="field"><label>사업자등록번호</label><input name="biz_no" value="${esc(d.biz_no)}"></div>
    </div>
    <div class="field"><label>기본 배송지</label><input name="address" value="${esc(d.address)}"></div>
    <p class="small mut">이메일(아이디)은 바꿀 수 없습니다.</p>
    <div class="ask-btns"><button type="button" class="btn ghost" data-x>취소</button><button class="btn pri">저장</button></div>
  </form>`;
  document.body.appendChild(ov);
  const f = $('form', ov);
  f.phone.oninput = () => f.phone.value = fmtPhone(f.phone.value);
  f.biz_no.oninput = () => f.biz_no.value = fmtBiz(f.biz_no.value);
  $('[data-x]', ov).onclick = () => ov.remove();
  f.onsubmit = async e => {
    e.preventDefault();
    const t = k => f[k].value.trim() || null;
    if (!t('company') || !t('manager_name') || !t('phone')) return toast('딜러사명·담당자·휴대폰은 비울 수 없습니다');
    const patch = { company: t('company'), branch: t('branch'), manager_name: t('manager_name'), position: t('position'), phone: t('phone'), biz_no: t('biz_no'), address: t('address') };
    if (f.brands) patch.brands = f.brands.value.split(',').map(x => x.trim()).filter(Boolean);
    try { await api.updDealer(id, patch); ov.remove(); await reload(); viewDealers(); toast('딜러 정보를 저장했습니다'); }
    catch (err) { toast(errMsg(err), 4000); }
  };
}

function editProduct(pid) {
  const p = A.products.find(x => x.id === pid);
  const ov = document.createElement('div');
  ov.className = 'ask-ov';
  ov.innerHTML = `<form class="ask pedit" novalidate>
    <h2 style="margin-top:0">${esc(p.name)} · 문구 수정</h2>
    ${A.brands.length ? `<div class="grid2">
      <div class="field"><label>브랜드<em>*</em></label><select name="brand">${A.brands.map(b => `<option ${b.name === pBrand(p) ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>
      <div class="field"><label>차종<em>*</em></label><input name="car" value="${esc(p.car)}" placeholder="예) 7X"></div>
    </div>` : ''}
    <div class="field"><label>상품명</label><input name="name" value="${esc(p.name)}"></div>
    <div class="grid2">
      <div class="field"><label>카테고리</label><input name="category" value="${esc(p.category)}"></div>
      <div class="field"><label>가격 기준 단위</label><input name="unit_note" value="${esc(p.unit_note)}" placeholder="예) 1세트(2개) 기준"></div>
    </div>
    <div class="field"><label>부제목</label><input name="subtitle" value="${esc(p.subtitle)}"></div>
    <div class="field"><label>특징 (한 줄에 하나)</label><textarea name="features" rows="4">${esc((p.features || []).join('\n'))}</textarea></div>
    <div class="field"><label>상품 정보표 (한 줄에 "항목: 내용")</label><textarea name="info" rows="5" placeholder="호환: 차종 · 연식&#10;구성: 2개 1세트&#10;소재: 실리콘">${esc(p.info)}</textarea></div>
    <div class="ask-btns"><button type="button" class="btn ghost" data-x>취소</button><button class="btn pri">저장</button></div>
  </form>`;
  document.body.appendChild(ov);
  const f = $('form', ov);
  $('[data-x]', ov).onclick = () => ov.remove();
  f.onsubmit = async e => {
    e.preventDefault();
    const t = k => f[k].value.trim();
    if (!t('name')) return toast('상품명을 입력해 주세요');
    const patch = { name: t('name'), category: t('category') || null, unit_note: t('unit_note') || null, subtitle: t('subtitle') || null,
      features: t('features').split('\n').map(x => x.trim()).filter(Boolean), info: t('info') || null };
    if (f.brand) { if (!t('car')) return toast('차종을 입력해 주세요'); Object.assign(patch, { brand: f.brand.value, car: t('car') }); }
    try { await api.updProduct(pid, patch); ov.remove(); await reload(); viewStock(); toast('상품 문구를 저장했습니다'); }
    catch (err) { toast(errMsg(err), 4000); }
  };
}

// ---------------------------------------------------------------- 로그인
function viewLogin(msg) {
  $('#nav').innerHTML = '';
  app().innerHTML = `
  <div class="auth"><div class="eyebrow">Admin</div><h1>관리자 로그인</h1><p class="lead">${msg || '관리자 계정으로 로그인해 주세요.'}</p>
    <form id="lf" novalidate>
      <div class="field"><label>이메일</label><input name="email" type="email" autocomplete="email"></div>
      <div class="field"><label>비밀번호</label><input name="password" type="password" autocomplete="current-password"></div>
      <button class="btn pri block">로그인</button><div class="err" id="lerr"></div>
    </form></div>`;
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    try { await api.signIn(e.target.email.value.trim(), e.target.password.value); boot(); }
    catch (err) { $('#lerr').textContent = errMsg(err); }
  };
}

// ---------------------------------------------------------------- 라우터
function route() {
  if (!A.me?.is_admin) return;
  const h = location.hash || '#/orders';
  renderNav();
  if (h.startsWith('#/stock')) viewStock();
  else if (h.startsWith('#/dealers')) viewDealers();
  else if (h.startsWith('#/settings')) viewSettings();
  else if (h.startsWith('#/notices')) viewNotices();
  else if (h.startsWith('#/inquiries')) viewInquiriesAdmin();
  else if (h.startsWith('#/coupons/points')) viewPoints();
  else if (h.startsWith('#/coupons')) viewCoupons();
  else if (h.startsWith('#/groupbuy')) viewGroupbuy();
  else if (h.startsWith('#/activity')) viewActivity();
  else if (h.startsWith('#/banners')) viewBanners();
  else viewOrders();
}

async function boot() {
  try {
    A.user = await api.user();
    if (!A.user) return viewLogin();
    A.me = await api.me(A.user.id);
    if (!A.me?.is_admin) return viewLogin('관리자 권한이 없는 계정입니다. 관리자 계정으로 다시 로그인해 주세요.');
    await reload();
    route();
  } catch (e) {
    app().innerHTML = `<div class="empty">불러오지 못했습니다.<br><span class="small">${esc(errMsg(e))}</span><br><button class="btn" onclick="location.reload()">새로고침</button></div>`;
  }
}

window.addEventListener('hashchange', route);
window.addEventListener('beforeunload', e => { if (Object.keys(A.dirty).length) { e.preventDefault(); e.returnValue = ''; } });
boot();
