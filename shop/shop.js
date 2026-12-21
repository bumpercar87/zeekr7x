// 브링고 딜러몰 (브랜드별 상품 · 딜러 전용 주문)
const S = { user: null, dealer: null, products: [], variants: [], settings: {}, orders: null, notices: [], inquiries: null, info: {}, pub: [], filter: '전체', brands: [], brand: null };

// ---------------------------------------------------------------- 데이터
const api = DEMO ? demoApi() : {
  async user() { const { data } = await sb.auth.getSession(); return data.session?.user || null; },
  async dealer(uid) {
    const { data, error } = await sb.from('dealers').select('*').eq('id', uid).maybeSingle();
    if (error) throw error; return data;
  },
  async catalog() {
    const [p, v, s, k] = await Promise.all([
      sb.from('products').select('*').eq('active', true).order('sort'),
      sb.from('variants').select('*').eq('active', true).order('product_id').order('sort'),
      sb.from('shop_settings').select('*').eq('id', 1).maybeSingle(),
      sb.from('kits').select('*').eq('active', true).order('sort').order('id'),
    ]);
    for (const r of [p, v, s]) if (r.error) throw r.error;
    return { products: p.data, variants: v.data, settings: s.data || {}, kits: k.error ? [] : k.data || [] };
  },
  // 켜진 브랜드 (SQL 55 실행 전이면 빈 목록 → 지커 하나로 동작)
  async brands() {
    const { data, error } = await sb.from('brands').select('*').eq('active', true).order('sort');
    return error ? [] : data || [];
  },
  async stock() {
    const { data, error } = await sb.from('variants').select('id,stock,active,price');
    if (error) throw error; return data;
  },
  async placeOrder(a) {
    const { data, error } = await sb.rpc('place_order', a);
    if (error) throw error; return data;
  },
  // 카드 주문 생성 (30분 안에 결제하지 않으면 자동 취소) / 결제 승인 (서버에서 금액 검증)
  async placeOrderCard(a) {
    const { data, error } = await sb.rpc('place_order_card', a);
    if (error) throw error; return data;
  },
  async confirmCard(body) {
    const { data, error } = await sb.functions.invoke('toss-confirm', { body });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).message || msg; } catch (e) { /* 기본 메시지 */ }
      throw new Error(msg);
    }
    return data;
  },
  async orders() {
    const { data, error } = await sb.from('orders').select('*, order_items(*)').eq('dealer_id', S.user.id).order('created_at', { ascending: false });
    if (error) throw error; return data;
  },
  async cancel(id) {
    const { error } = await sb.rpc('cancel_order', { p_order_id: id });
    if (error) throw error;
  },
  async myCoupons() {
    const { data, error } = await sb.rpc('my_coupons');
    if (error) throw error; return data || [];
  },
  // 포인트: 잔액 + 최근 내역
  async myPoints() {
    const [b, l] = await Promise.all([
      sb.rpc('point_balance'),
      sb.from('point_ledger').select('*').eq('dealer_id', S.user.id).order('created_at', { ascending: false }).limit(50),
    ]);
    if (b.error) throw b.error;
    return { balance: b.data || 0, list: l.data || [] };
  },
  async placeOrderPoints(a) {
    const { data, error } = await sb.rpc('place_order_points', a);
    if (error) throw error; return data;
  },
  async checkCoupon(code) {
    const { data, error } = await sb.rpc('check_coupon', { p_code: code });
    if (error) throw error; return data;
  },
  async notifyPaid(id) {
    const { error } = await sb.rpc('notify_paid', { p_order_id: id });
    if (error) throw error;
  },
  async confirmReceived(id) {
    const { error } = await sb.rpc('confirm_received', { p_order_id: id });
    if (error) throw error;
  },
  async inquiries() {
    const { data, error } = await sb.from('inquiries').select('*, orders(order_no)').eq('dealer_id', S.user.id).order('created_at', { ascending: false });
    if (error) throw error; return data;
  },
  async addInquiry(row) {
    const { error } = await sb.from('inquiries').insert(row);
    if (error) throw error;
  },
  // 장바구니 서버 저장 (기기 간 공유 + 관리자 '딜러 활동'에서 확인)
  async getCart() {
    const { data, error } = await sb.from('carts').select('items,updated_at').eq('dealer_id', S.user.id).maybeSingle();
    if (error) throw error; return data;
  },
  async saveCart(items) {
    const { error } = await sb.from('carts').upsert({ dealer_id: S.user.id, items, updated_at: new Date().toISOString() });
    if (error) throw error;
  },
  async logView(pid) { await sb.rpc('log_view', { p_product_id: pid }); },
  // 입고 알림 신청
  async myRestock() {
    const { data, error } = await sb.from('restock_requests').select('product_id').eq('dealer_id', S.user.id);
    if (error) throw error; return (data || []).map(r => r.product_id);
  },
  async addRestock(pid) { const { error } = await sb.from('restock_requests').upsert({ dealer_id: S.user.id, product_id: pid }, { onConflict: 'dealer_id,product_id', ignoreDuplicates: true }); if (error) throw error; },
  async delRestock(pid) { const { error } = await sb.from('restock_requests').delete().eq('dealer_id', S.user.id).eq('product_id', pid); if (error) throw error; },
  // 공동구매 (SQL 60): 모인 수량 · 내 신청 · 신청 · 취소
  async preorders() {
    const [c, m] = await Promise.all([sb.rpc('preorder_counts'), sb.from('preorder_requests').select('*').eq('dealer_id', S.user.id).order('created_at', { ascending: false })]);
    for (const r of [c, m]) if (r.error) throw r.error;
    return { counts: Object.fromEntries((c.data || []).map(x => [x.product_id, { qty: +x.qty, people: +x.people }])), mine: m.data || [] };
  },
  async requestPreorder(items, memo) { const { error } = await sb.rpc('request_preorder', { p_items: items, p_memo: memo || null }); if (error) throw error; },
  async cancelPreorder(id) { const { error } = await sb.rpc('cancel_preorder', { p_id: id }); if (error) throw error; },
  // 비회원 둘러보기: 상품 + 옵션 이름·사진 (가격·재고 없음)
  async publicCatalog() {
    const [p, v] = await Promise.all([
      sb.from('products').select('*').eq('active', true).order('sort'),
      sb.rpc('public_options'),
    ]);
    for (const r of [p, v]) if (r.error) throw r.error;
    return { products: p.data || [], variants: v.data || [] };
  },
  async publicProducts() {
    const { data } = await sb.from('products').select('*').eq('active', true).order('sort');
    return data || [];
  },
  async publicInfo() {
    const { data } = await sb.rpc('public_info');
    return data || {};
  },
  async banners() {
    const { data, error } = await sb.from('banners').select('*').eq('active', true).order('sort').order('id');
    if (error) throw error; return data || [];
  },
  async notices() {
    const { data, error } = await sb.from('notices').select('*').eq('active', true)
      .order('pinned', { ascending: false }).order('created_at', { ascending: false });
    if (error) throw error; return data;
  },
  async signIn(email, password) {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
  },
  async signUp(email, password, meta) {
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: meta, emailRedirectTo: location.origin + location.pathname } });
    if (error) throw error; return data;
  },
  async signOut() { await sb.auth.signOut(); },
  async updateMe(patch) {
    const { error } = await sb.from('dealers').update(patch).eq('id', S.user.id);
    if (error) throw error;
  },
  async updatePassword(password) {
    const { error } = await sb.auth.updateUser({ password });
    if (error) throw error;
  },
  async resetPassword(email) {
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) throw error;
  },
  async resend(email) {
    const { error } = await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) throw error;
  },
};

function demoApi() {
  const mode = new URLSearchParams(location.search).get('demo');
  let orders = store('zk_demo_orders') || [];
  let variants = null;
  const settings = { bank_name: '○○은행', bank_account: '000-000000-00-000', bank_holder: '브링고', pay_deadline_days: 3, same_day_cutoff: '15:00', shipping_fee: 3000, free_shipping_over: 100000, notice: '주문 후 3일 이내 입금해 주세요. 기한이 지나면 주문이 자동 취소되고 재고가 복원됩니다.', qty_discounts: [{ min: 30, rate: 5 }, { min: 50, rate: 10 }], ship_info: '출고: 입금 확인 후 1~2영업일 이내\n택배: CJ대한통운\n교환·반품: 수령 후 7일 이내, 미개봉 상품' , biz_name: '브링고', biz_email: 'bringgoglobal@gmail.com' };
  const dealer = { id: 'demo', email: 'demo@dealer.kr', company: '지커 파트너스', branch: '강남점', manager_name: '김딜러', phone: '010-1234-5678', address: '서울 강남구 테헤란로 000', status: mode === 'pending' ? 'pending' : 'approved' };
  return {
    async user() { return mode === 'login' && !store('zk_demo_in') ? null : { id: 'demo', email: dealer.email }; },
    async dealer() { return dealer; },
    async catalog() {
      const data = await (await fetch('demo_products.json', { cache: 'no-store' })).json();
      variants = variants || await (await fetch('demo_variants.json', { cache: 'no-store' })).json();
      const kp = (data || []).some(p => p.id === 13) ? 13 : 2;
      const kits = [{ id: 1, name: '출고 선물 패키지', subtitle: '차 받는 날 바로 쓰는 필름 · 키케이스 · 폰 거치대', discount_rate: 10,
        features: ['낱개로 사는 것보다 10% 더 할인', '칸마다 옵션을 골라 한 번에 담기', '출고 선물·인도 서비스용으로 추천'],
        slots: [{ label: '강화유리 보호필름', product_id: 1 }, { label: 'TPU 스마트키 케이스', product_id: 3 }, { label: kp === 13 ? '디스플레이 맥세이프 거치대' : '도어 버튼 스티커', product_id: kp }],
        image: 'shop/img/kit/k1_main1.jpg', images: ['shop/img/kit/k1_main1.jpg'] },
        { id: 2, name: '출고 선물 패키지 플러스', subtitle: '출고 선물 3종 + 센터콘솔 업그레이드 1종 골라 담기', discount_rate: 12,
        features: ['낱개로 사는 것보다 12% 더 할인', '무선충전 패드 · 컵홀더 · 암레스트 수납함 중 1종 선택', '출고 선물·인도 서비스용으로 추천'],
        slots: [{ label: '강화유리 보호필름', product_id: 1 }, { label: 'TPU 스마트키 케이스', product_id: 3 }, { label: kp === 13 ? '디스플레이 맥세이프 거치대' : '도어 버튼 스티커', product_id: kp }, { label: '센터콘솔 업그레이드 (1종 선택)', product_ids: [5, 11, 7] }],
        image: 'shop/img/kit/k2_main1.jpg', images: ['shop/img/kit/k2_main1.jpg'] }];
      // 실제 사이트와 같게: 1·2번은 숨김, 3번 디스플레이 3종 패키지만 판매 (supabase/49_kit_display.sql)
      const kit3 = { id: 3, name: '디스플레이 3종 패키지', subtitle: '강화유리 필름 · 실리콘 커버 · 맥세이프 거치대', discount_rate: 5,
        features: ['낱개로 사는 것보다 5% 할인', '칸마다 색상·옵션을 골라 한 번에 담기', '출고 선물·인도 서비스용으로 추천'],
        slots: [{ label: '강화유리 보호필름', product_id: 1 }, { label: '디스플레이 실리콘 커버', product_id: 6 }, { label: '디스플레이 맥세이프 거치대', product_id: 13 }],
        image: 'shop/img/kit/k3_main1.jpg', images: ['shop/img/kit/k3_main1.jpg'], pop_before: 1,
        intro_title: '맥세이프 거치대, 커버와 이렇게 같이 써요', intro_images: ['shop/img/p13/detail_04.jpg', 'shop/img/p13/detail_05.jpg', 'shop/img/p13/detail_06.jpg'] };
      return { products: data || [], variants, settings, kits: [kit3] };
    },
    async stock() { return variants; },
    async brands() { return (await fetch('demo_brands.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : []).catch(() => [])).filter(b => b.active); },
    async placeOrderCard(a) {
      const r = await this.placeOrder({ ...a, p_depositor: null });
      const o = orders.find(x => x.order_no === r.order_no);
      Object.assign(o, { pay_method: 'card', depositor_name: null, pay_deadline: new Date(Date.now() + 30 * 6e4).toISOString() });
      store('zk_demo_orders', orders); return r;
    },
    async confirmCard({ orderNo, paymentKey }) {
      const o = orders.find(x => x.order_no === orderNo);
      Object.assign(o, { status: 'paid', paid_at: new Date().toISOString(), payment_key: paymentKey, pay_info: { method: '카드', approvedAt: new Date().toISOString(), receiptUrl: null } });
      store('zk_demo_orders', orders); return { ok: true, order_no: orderNo };
    },
    async placeOrder(a) {
      let sub = 0; const items = [];
      for (const it of a.p_items) {
        const v = variants.find(x => x.id === it.variant_id);
        if (!v || v.stock < it.qty) throw new Error(`재고가 부족합니다 (남은 수량 ${v ? v.stock : 0}개)`);
      }
      const pq = {};
      for (const it of a.p_items) { const v = variants.find(x => x.id === it.variant_id); pq[v.product_id] = (pq[v.product_id] || 0) + it.qty; }
      for (const it of a.p_items) {
        const v = variants.find(x => x.id === it.variant_id), p = S.products.find(x => x.id === v.product_id);
        const rate = rateFor(pq[v.product_id], settings), u = unitPrice(v.price, rate);
        v.stock -= it.qty; sub += u * it.qty;
        items.push({ sku: v.sku, product_name: p.name, option_name: v.option_name, unit_price: u, list_price: v.price, discount_rate: rate, qty: it.qty, line_total: u * it.qty, variant_id: v.id });
      }
      const ship = sub >= settings.free_shipping_over ? 0 : settings.shipping_fee;
      const cp = a._coupon, cd = cp ? couponDiscount(cp, sub, ship) : 0;
      const d = new Date(), p2 = n => String(n).padStart(2, '0');
      const no = `Z${String(d.getFullYear()).slice(2)}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${String(orders.length + 1).padStart(4, '0')}`;
      const o = { id: Date.now(), order_no: no, status: 'pending_payment', subtotal: sub, shipping_fee: ship, total: sub + ship - cd, coupon_name: cp?.name, coupon_discount: cd, depositor_name: a.p_depositor, orderer_name: a.p_orderer_name, orderer_phone: a.p_orderer_phone, tax_invoice: a.p_tax_invoice, tax_biz_no: a.p_tax_biz_no, tax_email: a.p_tax_email, ship_name: a.p_ship_name, ship_phone: a.p_ship_phone, ship_address: a.p_ship_address, memo: a.p_memo, created_at: d.toISOString(), pay_deadline: new Date(+d + 3 * 864e5).toISOString(), order_items: items };
      orders.unshift(o); store('zk_demo_orders', orders);
      return { order_id: o.id, order_no: no, total: o.total };
    },
    async orders() { return orders; },
    async cancel(id) {
      const o = orders.find(x => x.id === id);
      if (!o || o.status !== 'pending_payment') throw new Error('입금 전 주문만 취소할 수 있습니다');
      o.status = 'cancelled'; o.cancelled_at = new Date().toISOString(); o.cancel_reason = '딜러 취소';
      for (const it of o.order_items) { const v = variants.find(x => x.id === it.variant_id); if (v) v.stock += it.qty; }
      store('zk_demo_orders', orders);
    },
    async banners() { return (store('zk_demo_banners') || []).filter(b => b.active !== false).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)).concat([]).length ? (store('zk_demo_banners') || []).filter(b => b.active !== false).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)) : [1, 2, 4].map(n => ({ id: n, image_url: `img/banner/dealer_d${n}_pc2.jpg`, image_mobile_url: `img/banner/dealer_d${n}_m2.jpg`, link: n === 4 ? '#/kit/3' : '#/products' })); },
    async notices() {
      const t = Date.now();
      return [
        { id: 1, title: '10월 9일 한글날 휴무 안내', body: '10/8(수) 오후 2시 입금 확인분까지 당일 출고되며,\n10/9 주문은 10/10(금)에 순차 출고됩니다.', pinned: true, created_at: new Date(t - 864e5).toISOString() },
        { id: 2, title: '무선충전 실리콘 패드 신규 입고', body: '그레이·화이트 먼저 입고되었습니다. 오렌지·퍼플은 사진 준비 중입니다.', pinned: false, created_at: new Date(t - 3 * 864e5).toISOString() },
        { id: 3, title: '딜러 주문 사이트 오픈 안내', body: '주문 후 안내된 계좌로 입금해 주시면 확인 후 순차 출고됩니다.', pinned: false, created_at: new Date(t - 6 * 864e5).toISOString() },
      ];
    },
    async myCoupons() { return orders.length ? [] : [{ id: 1, name: '첫 구매 10% 할인', kind: 'percent', value: 10, max_discount: 30000, min_order: 50000, first_order_only: true }, { id: 2, name: '무료배송 쿠폰', kind: 'free_ship', value: 0, min_order: 0 }]; },
    async checkCoupon(code) { if (code.toUpperCase() !== 'BRINGGO5000') throw new Error('쿠폰 코드를 확인해 주세요'); return { id: 3, name: '5,000원 할인', kind: 'amount', value: 5000, min_order: 30000 }; },
    async notifyPaid(id) { const o = orders.find(x => x.id === id); o.paid_notified_at = new Date().toISOString(); store('zk_demo_orders', orders); },
    async confirmReceived(id) { const o = orders.find(x => x.id === id); o.status = 'delivered'; o.delivered_by = 'dealer'; o.delivered_at = new Date().toISOString(); store('zk_demo_orders', orders); },
    async inquiries() { return store('zk_demo_inq') || []; },
    async preorders() {
      const l = store('zk_demo_pre') || [], counts = { 19: { qty: 11, people: 6 } };
      l.filter(r => ['requested', 'quoted'].includes(r.status)).forEach(r => { const c = counts[r.product_id] = counts[r.product_id] || { qty: 0, people: 0 }; if (!c.me) { c.me = 1; c.people++; } c.qty += r.qty; });
      return { counts, mine: l };
    },
    async requestPreorder(items, memo) {
      const l = store('zk_demo_pre') || [];
      items.forEach((it, i) => { const v = variants.find(x => x.id === it.variant_id), p = S.products.find(x => x.id === v.product_id);
        l.unshift({ id: Date.now() + i, dealer_id: 'demo', product_id: p.id, variant_id: v.id, product_name: p.name, option_name: v.option_name, unit_price: v.price, qty: it.qty, memo, status: 'requested', created_at: new Date().toISOString() }); });
      store('zk_demo_pre', l);
    },
    async cancelPreorder(id) { const l = store('zk_demo_pre') || []; l.find(r => r.id === id).status = 'cancelled'; store('zk_demo_pre', l); },
    async addInquiry(row) {
      const list = store('zk_demo_inq') || [];
      const o = orders.find(x => x.id === row.order_id);
      list.unshift({ id: Date.now(), status: 'open', created_at: new Date().toISOString(), orders: o ? { order_no: o.order_no } : null, ...row });
      store('zk_demo_inq', list);
    },
    async publicProducts() { return (await (await fetch('demo_products.json', { cache: 'no-store' })).json()); },
    async myPoints() {
      const l = store('zk_demo_points') || [{ id: 1, amount: 5000, kind: 'grant', reason: '오픈 감사 포인트', created_at: new Date().toISOString() }];
      return { balance: l.reduce((a, x) => a + x.amount, 0), list: [...l].reverse() };
    },
    async placeOrderPoints(a) {
      const kits = a.p_kits || [];
      const r = await this.placeOrder({ ...a, p_items: [...a.p_items, ...kits.flatMap(k => k.picks.map(id => ({ variant_id: id, qty: k.qty })))] }), pts = a.p_points || 0;
      const o = orders.find(x => x.order_no === r.order_no);
      if (kits.length) {
        let kd = 0;
        o.kits = kits.map(k => { const kk = kit(k.kit_id), its = k.picks.map(id => o.order_items.find(i => i.variant_id === id)), us = its.reduce((x, i) => x + i.unit_price, 0), pr = kitPrice(us, kk);
          kd += (us - pr) * k.qty; return { kit_id: k.kit_id, name: kk.name, qty: k.qty, unit_sum: us, price: pr, picks: its.map(i => ({ variant_id: i.variant_id, product_name: i.product_name, option_name: i.option_name })) }; });
        o.kit_discount = Math.min(kd, o.total); o.total -= o.kit_discount;
      }
      Object.assign(o, { points_used: pts, total: o.total - pts });
      if (pts && !o.total) Object.assign(o, { status: 'paid', paid_at: new Date().toISOString(), depositor_name: '포인트 결제' });
      store('zk_demo_orders', orders);
      const l = store('zk_demo_points') || [{ id: 1, amount: 5000, kind: 'grant', reason: '오픈 감사 포인트', created_at: new Date().toISOString() }];
      l.push({ id: Date.now(), amount: -pts, kind: 'use', reason: '주문 사용 · ' + r.order_no, created_at: new Date().toISOString() }); store('zk_demo_points', l);
      return { ...r, total: o.total };
    },
    async myRestock() { return (store('zk_demo_restock') || []).map(r => r.product_id); },
    async addRestock(pid) { const l = (store('zk_demo_restock') || []).filter(r => r.product_id !== pid); l.push({ dealer_id: 'demo', product_id: pid, created_at: new Date().toISOString(), notified_at: null }); store('zk_demo_restock', l); },
    async delRestock(pid) { store('zk_demo_restock', (store('zk_demo_restock') || []).filter(r => r.product_id !== pid)); },
    async getCart() { return store('zk_demo_cartsrv'); },
    async saveCart(items) { store('zk_demo_cartsrv', { items, updated_at: new Date().toISOString() }); },
    async logView(pid) { const l = store('zk_demo_views') || []; l.push({ dealer_id: S.user ? 'demo' : null, product_id: pid, viewed_at: new Date().toISOString() }); store('zk_demo_views', l); },
    async publicCatalog() {
      const products = await (await fetch('demo_products.json', { cache: 'no-store' })).json();
      const vs = await (await fetch('demo_variants.json', { cache: 'no-store' })).json();
      return { products, variants: vs.map(({ id, product_id, option_name, image, sort, stock }) => ({ id, product_id, option_name, image, sort, in_stock: stock > 0 })) };
    },
    async publicInfo() { return { biz_name: '브링고', biz_email: 'bringgoglobal@gmail.com' }; },
    async signIn() { store('zk_demo_in', 1); },
    async signUp() { return { session: null }; },
    async resend() {},
    async updateMe(patch) { Object.assign(dealer, patch); },
    async updatePassword() {},
    async resetPassword() {},
    async signOut() { try { localStorage.removeItem('zk_demo_in'); } catch (e) {} },
  };
}

// ---------------------------------------------------------------- 장바구니
const cartKey = () => 'zk_cart_' + (S.user?.id || 'anon');
const getCart = () => store(cartKey()) || [];
function setCart(c) {
  store(cartKey(), c); store(cartKey() + '_at', Date.now()); renderNav();
  clearTimeout(setCart._t);
  if (S.user && S.dealer?.status === 'approved') setCart._t = setTimeout(() => api.saveCart(c).catch(() => {}), 800);
}
// 로그인 직후: 서버 장바구니가 이 기기 것보다 최신이면 가져오고, 아니면 이 기기 것을 올림
async function syncCart() {
  try {
    const srv = await api.getCart(), localAt = store(cartKey() + '_at') || 0, local = getCart();
    if (srv && new Date(srv.updated_at).getTime() > localAt) { store(cartKey(), srv.items || []); store(cartKey() + '_at', new Date(srv.updated_at).getTime()); }
    else if (local.length || srv) await api.saveCart(local);
  } catch (e) { /* 장바구니는 이 기기 것으로 계속 사용 */ }
}
// 패키지: 칸마다 고른 옵션(picks) · 가격 = 구성품 합계 × (100−할인율)% → 천 원 단위 내림
const kit = id => (S.kits || []).find(k => k.id === id);
const kitPrice = (sum, k) => Math.floor(sum * (100 - (k?.discount_rate ?? 10)) / 100 / 1000) * 1000;
const slotPids = sl => sl.product_ids || [sl.product_id];   // 칸 하나에 상품 하나, 또는 여러 상품 중 택1
const kitSlotVs = sl => S.variants.filter(v => slotPids(sl).includes(v.product_id));
function addKitToCart(kit_id, picks, qty) {
  const c = getCart(), line = c.find(x => x.kit_id === kit_id && (x.picks || []).join() === picks.join());
  if (line) line.qty += qty; else c.push({ kit_id, picks, qty });
  setCart(c);
}
// 장바구니 계산 (cartTotal · viewCart 공용): 패키지 구성품도 수량 할인·재고 계산에 포함
function cartCalc(cart) {
  const need = {}, pq = {};
  const add = (v, q) => { need[v.id] = (need[v.id] || 0) + q; pq[v.product_id] = (pq[v.product_id] || 0) + q; };
  cart.forEach(c => (c.kit_id ? (c.picks || []).map(variant) : [variant(c.variant_id)]).forEach(v => v && add(v, c.qty)));
  const unit = v => unitPrice(v.price, rateFor(pq[v.product_id], S.settings));
  let sub = 0, listSub = 0, kdisc = 0;
  cart.forEach(c => {
    if (c.kit_id) {
      const k = kit(c.kit_id), vs = (c.picks || []).map(variant);
      if (!k || !vs.length || vs.some(v => !v)) return;
      const us = vs.reduce((a, v) => a + unit(v), 0);
      sub += us * c.qty; listSub += vs.reduce((a, v) => a + v.price, 0) * c.qty; kdisc += (us - kitPrice(us, k)) * c.qty;
    } else { const v = variant(c.variant_id); if (v) { sub += unit(v) * c.qty; listSub += v.price * c.qty; } }
  });
  return { need, pq, unit, sub, listSub, kdisc };
}
const cartNeed = vid => cartCalc(getCart()).need[vid] || 0;
function addToCart(variant_id, qty) {
  const c = getCart(), line = c.find(x => x.variant_id === variant_id);
  if (line) line.qty += qty; else c.push({ variant_id, qty });
  setCart(c);
}
const variant = id => S.variants.find(v => v.id === id);
const product = id => S.products.find(p => p.id === id);
const shippingFor = sub => {
  const s = S.settings;
  if (!sub) return 0;
  return s.free_shipping_over != null && sub >= s.free_shipping_over ? 0 : (s.shipping_fee || 0);
};

// ---------------------------------------------------------------- 공통 UI
// 화면에 보이는 이름: 담당자 성함 + 직급 (예: 전지수 매니저)
const personName = d => esc([d.manager_name || d.company, d.position].filter(Boolean).join(' '));

function renderNav() {
  const nav = $('#nav');
  if (!S.user && S.guest) {
    nav.innerHTML = `<a href="#/products" class="on">상품 둘러보기</a><a href="#/login">로그인</a><a href="#/signup" class="nav-cta">가입 신청</a>`;
    return;
  }
  if (!S.user || S.dealer?.status !== 'approved') {
    nav.innerHTML = S.user ? `<button data-act="logout">로그아웃</button>` : '';
    return;
  }
  const n = getCart().reduce((a, x) => a + x.qty, 0);
  const r = location.hash || '#/';
  const on = h => {
    if (h === '#/') return r === '#/' || r === '#' || r === '';
    if (h === '#/products') return r.startsWith('#/products') || r.startsWith('#/p/') || r.startsWith('#/kit/');
    return r.startsWith(h);
  };
  const c = h => on(h) ? 'on' : '';
  // 딜러가 할 일이 있는 주문: 입금 알림 전 입금대기 + 받았어요 전 배송중
  const todo = (S.orders || []).filter(o => (o.status === 'pending_payment' && !o.paid_notified_at) || o.status === 'shipped').length;
  const openInq = (S.inquiries || []).filter(q => q.status === 'answered' && !store('zk_seen_' + q.id)).length;
  nav.innerHTML = `
    <a href="#/" class="${c('#/') || c('#/products')}">상품</a>
    <a href="#/orders" class="${c('#/orders')}">주문내역${todo ? `<span class="cnt">${todo}</span>` : ''}</a>
    <a href="#/inquiries" class="${c('#/inquiries')}">문의${openInq ? `<span class="cnt">${openInq}</span>` : ''}</a>
    <a href="#/cart" class="${c('#/cart')}">장바구니${n ? `<span class="cnt">${n}</span>` : ''}</a>
    ${S.dealer.is_admin ? `<a href="admin.html${DEMO ? location.search : ''}" class="admin-link"><span class="pc">관리자</span><span class="mo">관리</span></a>` : ''}
    <a href="#/me" class="who ${c('#/me')}" title="${esc(S.dealer.company)}${S.dealer.branch ? ' ' + esc(S.dealer.branch) : ''} · 내 정보"><span class="pc">${personName(S.dealer)}님</span><span class="mo">내 정보</span></a>
    <button data-act="logout" class="pc">로그아웃</button>`;
}

// 말풍선 아이콘 (카카오톡 노란색 톤)
const KAKAO_ICON = '<svg class="kk-svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#191600" d="M12 3.5c-5 0-9 3.1-9 7 0 2.5 1.7 4.7 4.2 5.9l-.9 3.3c-.1.3.3.6.6.4l3.9-2.6c.4 0 .8.1 1.2.1 5 0 9-3.1 9-7s-4-7.1-9-7.1z"/></svg>';


document.addEventListener('click', async e => {
  if (e.target.closest('[data-act="logout"]')) {
    await api.signOut();
    S.user = S.dealer = null; S.orders = null;
    location.hash = '#/';
    boot();
  }
  const cp = e.target.closest('[data-copy]');
  if (cp) {
    try { await navigator.clipboard.writeText(cp.dataset.copy); toast('복사했습니다'); } catch (err) { toast(cp.dataset.copy); }
  }
});

const app = () => $('#app');

// ---------------------------------------------------------------- 로그인 / 가입
// 가입 신청: 취급 브랜드 (여러 개 가능 · 기타 → 직접 입력)
const JOIN_BRANDS = ['지커', '뷰익', 'BMW', '폴스타', '현대·기아', '기타'];
function viewAuth(tab = 'login') {
  const signup = tab === 'signup';
  app().innerHTML = `
  <div class="auth-wrap su">
  <div class="auth">
    <div class="eyebrow">Dealer Mall</div>
    <h1>${signup ? '딜러 가입 신청' : '딜러 전용 주문'}</h1>
    ${signup
      ? '<p class="lead">가입 신청 후 승인되면 공급가 확인과 주문이 가능합니다.<span class="welcome-pt">승인되면 <b>첫 구매 지원금 5,000P</b>를 바로 드려요</span></p>'
      : '<p class="lead lead2"><span>처음이신가요? <a href="#" data-tab-link="signup">가입 신청</a> 후 승인되면 이용할 수 있어요.</span><span>승인된 계정으로 로그인하면 공급가 확인과 주문이 가능합니다.</span></p>'}
    ${signup ? '' : `<a class="guest-card" href="#/products">
      <div class="gc-thumbs" id="gcthumbs"></div>
      <div class="gc-txt"><span class="gc-k">비회원 둘러보기</span><b>회원이 아니신가요?<br>상품부터 구경해보세요.</b><span class="gc-s">어떤 상품을 파는지 바로 볼 수 있어요 · 공급가는 가입 승인 후 공개</span></div>
      <span class="gc-go">→</span>
    </a>`}
    <div class="tabs">
      <button data-tab="login" class="${signup ? '' : 'on'}">로그인</button>
      <button data-tab="signup" class="${signup ? 'on' : ''}">가입 신청</button>
    </div>
    <form id="authf" class="${signup ? 'panel' : ''}" novalidate>
      ${signup ? `
      <div class="grid2">
        <div class="field br-field"><label>취급 브랜드<em>*</em> <span class="mut" style="font-weight:400">여러 개 고를 수 있어요</span></label>
          <div class="brpick">${JOIN_BRANDS.map(b => `<label><input type="checkbox" name="brands" value="${esc(b)}" ${b === S.brand ? 'checked' : ''}><span>${esc(b)}</span></label>`).join('')}</div>
          <input name="brand_etc" placeholder="브랜드를 적어 주세요" hidden style="margin-top:8px"></div>
        <div class="field"><label>딜러사명<em>*</em></label><input name="company" placeholder="예) ○○모터스"></div>
        <div class="field"><label>지점(전시장)<em>*</em></label><input name="branch" placeholder="예) 강남점"></div>
        <div class="field"><label>담당자 성함<em>*</em></label><input name="manager_name" required></div>
        <div class="field"><label>직급/직책</label><input name="position" placeholder="예) 매니저, 대리, 지점장"></div>
        <div class="field"><label>휴대폰<em>*</em></label><input name="phone" required inputmode="tel" placeholder="010-0000-0000"></div>
      </div>
      <div class="field"><label>사업자등록번호</label><input name="biz_no" inputmode="numeric" placeholder="000-00-00000"><span class="hint">세금계산서 발행용 (나중에 입력해도 됩니다)</span></div>
      ${addrField('기본 배송지')}
      <hr style="border:0;border-top:1px solid var(--hair);margin:8px 0 18px">` : ''}
      <div class="field"><label>이메일 (아이디)${signup ? '<em>*</em>' : ''}</label><input name="email" type="email" required autocomplete="email"></div>
      <div class="${signup ? 'grid2' : ''}">
        <div class="field"><label>비밀번호${signup ? '<em>*</em>' : ''}</label><input name="password" type="password" required autocomplete="${signup ? 'new-password' : 'current-password'}" ${signup ? 'placeholder="6자 이상"' : ''}></div>
        ${signup ? `<div class="field"><label>비밀번호 확인<em>*</em></label><input name="password2" type="password" required autocomplete="new-password"></div>` : ''}
      </div>
      ${signup ? `<label class="check"><input type="checkbox" name="agree"> <span><a href="#/terms" target="_blank">이용약관</a>과 <a href="#/privacy" target="_blank">개인정보 처리방침</a>을 확인했으며, 주문 처리 및 배송을 위한 개인정보(성함, 연락처, 이메일, 주소) 수집·이용에 동의합니다.</span></label>` : ''}
      <button class="btn pri block" type="submit">${signup ? '가입 신청하기' : '로그인'}</button>
      <div class="err" id="autherr"></div>
      ${signup ? '' : '<p class="forgot"><a href="#" id="forgot">비밀번호를 잊으셨나요?</a></p>'}
    </form>
  </div>
  </div>`;

  if (!signup) fillGuestThumbs();
  $$('.tabs button').forEach(b => b.onclick = () => viewAuth(b.dataset.tab));
  $$('[data-tab-link]').forEach(a => a.onclick = e => { e.preventDefault(); viewAuth(a.dataset.tabLink); });
  $('#forgot') && ($('#forgot').onclick = e => { e.preventDefault(); viewForgot(); });
  const f = $('#authf');
  if (signup) {
    // '기타'를 고르면 브랜드 직접 입력칸 열기
    $$('[name=brands]', f).forEach(c => c.onchange = () => {
      const etc = $$('[name=brands]', f).some(x => x.value === '기타' && x.checked);
      f.brand_etc.hidden = !etc; if (!etc) f.brand_etc.value = ''; else if (c.value === '기타') f.brand_etc.focus();
    });
    f.phone.oninput = () => f.phone.value = fmtPhone(f.phone.value);
    f.biz_no.oninput = () => f.biz_no.value = fmtBiz(f.biz_no.value);
    bindAddr(f);
  }
  f.onsubmit = async ev => {
    ev.preventDefault();
    const err = $('#autherr'), btn = f.querySelector('button[type=submit]');
    err.textContent = '';
    const v = k => (f[k]?.value || '').trim();
    $$('.bad', f).forEach(x => x.classList.remove('bad'));
    const brandsOf = () => $$('[name=brands]:checked', f).map(x => x.value === '기타' ? v('brand_etc') : x.value).filter(Boolean);
    const fail = (k, msg) => {
      const el = k === 'brands' ? $('[name=brands]', f) : f[k]; err.textContent = msg;
      if (el) { (el.closest('.field') || el.closest('label') || el).classList.add('bad'); el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      return false;
    };
    const checks = signup ? [
      ['brands', !brandsOf().length, '취급 브랜드를 골라 주세요.'],
      ['company', !v('company'), '딜러사명을 입력해 주세요.'],
      ['branch', !v('branch'), '지점명을 입력해 주세요.'],
      ['manager_name', !v('manager_name'), '담당자 성함을 입력해 주세요.'],
      ['phone', v('phone').replace(/\D/g, '').length < 9, '휴대폰 번호를 정확히 입력해 주세요.'],
      ['email', !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v('email')), '이메일을 정확히 입력해 주세요.'],
      ['password', v('password').length < 6, '비밀번호는 6자 이상이어야 합니다.'],
      ['password2', v('password') !== v('password2'), '비밀번호 확인이 일치하지 않습니다.'],
      ['agree', !f.agree?.checked, '약관과 개인정보 수집·이용에 동의해 주세요.'],
    ] : [
      ['email', !v('email'), '이메일을 입력해 주세요.'],
      ['password', !v('password'), '비밀번호를 입력해 주세요.'],
    ];
    for (const [k, bad, msg] of checks) if (bad) return fail(k, msg);
    btn.disabled = true;
    try {
      if (signup) {
        const meta = { brands: brandsOf(), company: v('company'), branch: v('branch') || null, manager_name: v('manager_name'), position: v('position') || null, phone: v('phone'), biz_no: v('biz_no') || null, address: addrValue(f) || null };
        const r = await api.signUp(v('email'), v('password'), meta);
        // 이미 가입된 이메일이면 Supabase가 성공처럼 응답하지만 메일은 보내지 않음 (identities 가 비어 있음)
        if (r.user && Array.isArray(r.user.identities) && r.user.identities.length === 0) {
          return fail('email', '이미 가입된 이메일입니다. 로그인하거나 비밀번호 찾기를 이용해 주세요.');
        }
        if (!r.session) return viewVerify(v('email'));
      } else {
        try { await api.signIn(v('email'), v('password')); }
        catch (e1) { if (/Email not confirmed/i.test(e1.message || '')) return viewVerify(v('email')); throw e1; }
      }
      S.popShown = false;   // 같은 탭에서 로그아웃 → 다시 로그인해도 필독 공지가 뜨게
      await boot();
    } catch (e2) {
      err.textContent = errMsg(e2);
    } finally { btn.disabled = false; }
  };
}

// 로그인 화면의 비회원 둘러보기 카드에 상품 사진 4장
async function fillGuestThumbs() {
  if (!S.pub.length) S.pub = (await api.publicProducts().catch(() => [])).filter(inBrand);
  const g = $('#gcthumbs');
  if (g) g.innerHTML = S.pub.filter(p => p.image).slice(0, 4).map(p => `<img src="${thumb(p.image)}" alt="" loading="lazy">`).join('');
}

function contactLine() {
  const i = S.info;
  return `<div class="contact-line">
    ${window.KAKAO_CHANNEL_URL ? `<a class="btn sm kakao-btn" href="${esc(window.KAKAO_CHANNEL_URL)}" target="_blank" rel="noopener">카카오톡 문의</a>` : ''}
    ${i.biz_email ? `<a class="btn sm ghost" href="mailto:${esc(i.biz_email)}">${esc(i.biz_email)}</a>` : ''}
    ${i.biz_phone ? `<a class="btn sm ghost" href="tel:${esc(i.biz_phone)}">${esc(i.biz_phone)}</a>` : ''}
  </div>`;
}

// 사이트 하단 사업자 정보
function renderFooter() {
  const i = S.info, f = $('#foot');
  if (!f) return;
  // 값이 있는 항목만 표시 (주소는 화면에 노출하지 않음 · 거래명세서 등 서류에만 사용)
  const row = (k, x) => x ? `<span>${k} ${esc(x)}</span>` : '';
  const rows = [row('상호', i.biz_name), row('대표', i.biz_owner), row('사업자등록번호', i.biz_no), row('통신판매업 신고', i.mail_order_no),
    row('연락처', [i.biz_phone, i.biz_email].filter(Boolean).join(' · ')), row('개인정보 관리책임자', i.privacy_officer)].join('');
  f.innerHTML = `<div class="wrap">
    <img class="ft-logo" src="img/brand/bringgo_pc_line_black.png" alt="bringgo" width="116" height="50">
    <div class="ft-links">${S.user && !S.guest ? '<a href="#/notices">공지사항</a><a href="#/inquiries">1:1 문의</a>' : ''}${window.KAKAO_CHANNEL_URL ? `<a href="${esc(window.KAKAO_CHANNEL_URL)}" target="_blank" rel="noopener">카카오톡 문의</a>` : ''}</div>
    <div class="ft-links ft-policy"><a href="#/terms">이용약관</a><a href="#/privacy"><b>개인정보 처리방침</b></a></div>
    ${rows ? `<details class="ft-biz"><summary>사업자 정보</summary><div class="ft-info">${rows}</div></details>` : ''}
    <div class="ft-copy">© ${new Date().getFullYear()} ${esc(i.biz_name || 'BRINGGO')}. 딜러 전용 B2B 주문 사이트</div>
  </div>`;
}

function viewPolicy(kind) {
  const i = S.info, co = esc(i.biz_name || '브링고'), mail = esc(i.biz_email || ''), officer = esc(i.privacy_officer || '(설정 필요)');
  const privacy = `
    <p>${co}(이하 "회사")는 딜러 전용 주문 서비스 제공을 위해 아래와 같이 개인정보를 처리합니다.</p>
    <h3>1. 수집 항목</h3><p>필수: 딜러사명, 지점명, 담당자 성함, 휴대폰 번호, 이메일, 비밀번호<br>선택: 직급/직책, 사업자등록번호, 기본 배송지<br>주문 시: 주문 담당자, 받는 분 성함·연락처·주소, 입금자명, 세금계산서 발행 정보<br>서비스 이용 시 자동 기록: 상품 조회 기록, 장바구니 내역 (재고 준비·상품 안내 목적)</p>
    <h3>2. 수집·이용 목적</h3><p>회원 가입 및 승인, 주문 접수·입금 확인·배송, 세금계산서 발행, 문의 응대, 주문 관련 안내 메일 발송</p>
    <h3>3. 보유 기간</h3><p>회원 탈퇴 시까지. 단, 관계 법령(전자상거래법 등)에 따라 계약·대금결제·재화 공급 기록은 5년, 소비자 불만·분쟁 처리 기록은 3년간 보관합니다.</p>
    <h3>4. 제3자 제공 및 처리 위탁</h3><p>배송을 위해 택배사에 받는 분 성함·연락처·주소를 제공합니다. 서비스 운영을 위해 Supabase(데이터 보관), Google(메일 발송·주문 기록)을 이용합니다.</p>
    <h3>5. 이용자의 권리</h3><p>언제든지 내 정보에서 개인정보를 열람·수정할 수 있으며, 삭제(탈퇴)를 원하시면 아래 연락처로 요청해 주세요.</p>
    <h3>6. 개인정보 관리책임자</h3><p>${officer}${mail ? ` · ${mail}` : ''}</p>`;
  const terms = `
    <h3>제1조 (목적)</h3><p>이 약관은 ${co}이(가) 운영하는 딜러 전용 주문 사이트의 이용 조건과 절차를 정합니다.</p>
    <h3>제2조 (이용 대상)</h3><p>자동차 판매 딜러사 및 그 임직원으로서 회사의 승인을 받은 회원만 이용할 수 있습니다. 회사는 가입 신청 내용을 확인한 뒤 승인 여부를 결정합니다.</p>
    <h3>제3조 (주문과 결제)</h3><p>주문은 무통장 입금으로 결제하며, 안내된 입금 기한이 지나면 주문은 자동 취소됩니다. 표시된 공급가는 부가세 포함 금액입니다.</p>
    <h3>제4조 (배송)</h3><p>입금 확인 후 영업일 기준 1~2일 이내 출고하며, 주문서에 입력된 배송지로 발송합니다.</p>
    <h3>제5조 (교환·반품)</h3><p>상품 수령 후 7일 이내 미개봉·미사용 상품에 한해 교환·반품이 가능합니다. 불량 상품은 사진과 함께 1:1 문의로 접수해 주시면 회사가 배송비를 부담합니다.</p>
    <h3>제6조 (회원 정보 관리)</h3><p>회원은 계정 정보를 타인에게 양도·공유할 수 없으며, 정보 변경 시 내 정보에서 직접 수정해야 합니다.</p>
    <h3>제7조 (분쟁 해결)</h3><p>이 약관에 정하지 않은 사항은 관계 법령과 상관례에 따릅니다.</p>`;
  app().innerHTML = `
  <a class="back" href="#/">← 돌아가기</a>
  <div class="page-head" style="padding-top:16px"><div><div class="eyebrow">Policy</div><h1>${kind === 'privacy' ? '개인정보 처리방침' : '이용약관'}</h1></div></div>
  <article class="policy">${kind === 'privacy' ? privacy : terms}<p class="small mut" style="margin-top:30px">시행일: 2026년 10월</p></article>`;
}

function viewVerify(email) {
  app().innerHTML = `
  <div class="auth"><div class="notice">
    <div class="ic">STEP 1 / 2 · 이메일 인증</div><h2>인증 메일을 보냈습니다</h2>
    <p class="mut"><b style="color:var(--ink)">${esc(email)}</b> 메일함에서<br><b style="color:var(--ink)">[이메일 인증하기]</b> 버튼을 누르면 가입 신청이 접수됩니다.<br>
    <span class="small">메일이 없다면 스팸함도 확인해 주세요.</span></p>
    <p class="small mut" style="margin-top:14px">인증 후 관리자 승인이 완료되면 안내 메일을 한 번 더 보내드립니다.</p>
    <div style="display:flex;gap:8px;justify-content:center;margin-top:20px">
      <button class="btn" id="resend">인증 메일 다시 보내기</button><button class="btn ghost" id="go">로그인 화면으로</button>
    </div>
    <div class="err" id="rerr"></div>
  </div></div>`;
  $('#go').onclick = () => viewAuth('login');
  $('#resend').onclick = async () => {
    const b = $('#resend'); b.disabled = true;
    try { await api.resend(email); toast('인증 메일을 다시 보냈습니다'); }
    catch (e) { $('#rerr').textContent = errMsg(e); }
    setTimeout(() => b.disabled = false, 30000);
  };
}

function viewForgot() {
  app().innerHTML = `
  <div class="auth">
    <div class="eyebrow">Password</div><h1>비밀번호 찾기</h1>
    <p class="lead">가입한 이메일을 입력하시면 비밀번호 재설정 링크를 보내드립니다.</p>
    <form id="ff" novalidate>
      <div class="field"><label>이메일 (아이디)</label><input name="email" type="email" autocomplete="email"></div>
      <button class="btn pri block" type="submit">재설정 메일 받기</button>
      <div class="err" id="ferr"></div>
      <p class="forgot"><a href="#" id="back">← 로그인으로 돌아가기</a></p>
    </form>
  </div>`;
  $('#back').onclick = e => { e.preventDefault(); viewAuth('login'); };
  $('#ff').onsubmit = async e => {
    e.preventDefault();
    const email = e.target.email.value.trim(), btn = e.target.querySelector('button');
    if (!email) return $('#ferr').textContent = '이메일을 입력해 주세요.';
    btn.disabled = true;
    try {
      await api.resetPassword(email);
      viewNotice('메일을 보냈습니다', `<b>${esc(email)}</b> 메일함에서 <b>[비밀번호 재설정]</b> 버튼을 눌러 주세요.<br><span class="small">메일이 없다면 스팸함도 확인해 주세요.</span>`, true);
    } catch (err) { $('#ferr').textContent = errMsg(err); btn.disabled = false; }
  };
}

function viewNewPassword() {
  renderNav();
  app().innerHTML = `
  <div class="auth">
    <div class="eyebrow">Password</div><h1>새 비밀번호 설정</h1>
    <p class="lead">앞으로 로그인할 때 쓸 새 비밀번호를 입력해 주세요.</p>
    <form id="nf" novalidate>
      <div class="field"><label>새 비밀번호</label><input name="pw" type="password" autocomplete="new-password" placeholder="6자 이상"></div>
      <div class="field"><label>새 비밀번호 확인</label><input name="pw2" type="password" autocomplete="new-password"></div>
      <button class="btn pri block" type="submit">비밀번호 변경</button>
      <div class="err" id="nerr"></div>
    </form>
  </div>`;
  $('#nf').onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    if (f.pw.value.length < 6) return $('#nerr').textContent = '비밀번호는 6자 이상이어야 합니다.';
    if (f.pw.value !== f.pw2.value) return $('#nerr').textContent = '비밀번호 확인이 일치하지 않습니다.';
    try {
      await api.updatePassword(f.pw.value);
      RECOVERY = false;
      toast('비밀번호를 변경했습니다');
      history.replaceState(null, '', location.pathname + location.search);
      boot();
    } catch (err) { $('#nerr').textContent = errMsg(err); }
  };
}

function viewNotice(title, html, toLogin) {
  app().innerHTML = `
  <div class="auth"><div class="notice">
    <div class="ic">NOTICE</div><h2>${title}</h2>
    <p class="mut">${html}</p>
    ${toLogin ? `<div style="display:flex;gap:8px;justify-content:center;margin-top:20px"><button class="btn" id="go">로그인 화면으로</button></div>` : ''}
  </div></div>`;
  $('#go') && ($('#go').onclick = () => viewAuth('login'));
  $('#re') && ($('#re').onclick = () => boot());
}

// ---------------------------------------------------------------- 상품 목록
// 비회원 가격 자리: 실제 숫자는 넣지 않고 가짜 숫자를 흐리게
const GUEST_BAR = '<div class="guest-bar"><span><b>비회원 둘러보기</b> · 공급가와 주문은 딜러 가입 승인 후 이용할 수 있어요.</span><a class="btn pri sm" href="#/signup">가입 신청</a></div>';
const LOCKED_PRICE = '<div class="price locked"><span class="blur" aria-hidden="true">88,000원</span><small>회원 전용가</small></div>';

// 상태: now = 재고 있음(바로 출고) / soon = 재고 없고 입고 예정 시기 있음 / out = 품절
function productSummary(p) {
  const vs = S.variants.filter(v => v.product_id === p.id);
  const st = has => p.preorder ? 'pre' : has ? 'now' : (p.arrival ? 'soon' : 'out');   // pre = 공동구매(주문 수입)
  if (S.guest) {   // 비회원은 가격·수량을 모르고 재고 유무만 앎
    const has = vs.some(v => v.in_stock !== false);
    return { vs, min: 0, max: 0, stock: has ? 1 : 0, low: false, status: st(has) };
  }
  const prices = vs.map(v => v.price);
  const min = Math.min(...prices), max = Math.max(...prices);
  const stock = vs.reduce((a, v) => a + v.stock, 0);
  const low = vs.some(v => v.stock > 0 && v.stock <= 5);
  return { vs, min, max, stock, low, status: st(stock > 0) };
}
// 사진 없는 옵션: '매트 (저반사)' → 이름 '매트' + 설명 '저반사'
const optText = name => { const m = String(name).match(/^(.*?)\s*\((.+)\)\s*$/); return m ? `<b>${esc(m[1])}</b><span class="od">${esc(m[2])}</span>` : `<b>${esc(name)}</b>`; };
const statusOf = p => productSummary(p).status;
const arrivalLabel = p => `${p.arrival} 입고 예정`;
const STATUS_ORDER = { now: 0, pre: 1, soon: 2, out: 3 };
const byAvail = (a, b) => STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)] || (statusOf(a) === 'soon' ? String(a.arrival).localeCompare(String(b.arrival), 'ko', { numeric: true }) : 0);

// 태그: BEST · NEW + 입고 예정 칸에 글자가 있으면 재고와 상관없이 '○○ 입고 예정' (입고 후 칸을 비우면 사라짐)
const tagsHtml = p => `${p.is_best ? '<span class="tagb best">BEST</span>' : ''}${p.is_new ? '<span class="tagb new">NEW</span>' : ''}`;
// 공동구매: 모인 수량 / 목표
const preMin = p => p.preorder_min || 30;
const preU = p => p.preorder_unit === 'people' ? '명' : '개';
const preBar = p => {
  const c = S.pre?.counts?.[p.id] || { qty: 0, people: 0 }, m = preMin(p), u = preU(p), n = u === '명' ? c.people : c.qty;
  return `<div class="gb"><div class="gb-bar"><i style="width:${Math.min(100, n / m * 100)}%"></i></div><div class="gb-t">${n ? `<b>${won(n)}${u}</b> ${u === '명' ? '참여 중' : '모였어요'} <span>목표 ${won(m)}${u}</span>` : `<b>${won(m)}${u}</b> 모이면 발주해요`}</div></div>`;
};
const PRE_ST = { requested: '모집 중', quoted: '확정 · 입금 대기', ordered: '발주 완료', done: '발송 완료', cancelled: '취소됨' };
const statusTag = (p, status) => status === 'pre' ? '<span class="tagb soon">공동구매</span>' : p.arrival && status !== 'out' ? `<span class="tagb soon">${esc(arrivalLabel(p))}</span>` : '';

function productCard(p) {
  const s = productSummary(p);
  if (!s.vs.length) return '';
  return `
  <a class="card ${s.status === 'out' ? 'out' : ''}" href="#/p/${p.id}">
    <div class="ph"><img src="${thumb(p.image)}" alt="" loading="lazy">
      <span class="tags">${statusTag(p, s.status)}${tagsHtml(p)}</span>
      ${s.status === 'out' ? '<span class="soldout">품절</span>' : ''}</div>
    <div class="cat">${esc(p.category || '')} · 옵션 ${s.vs.length}</div>
    <h3>${esc(p.name)}</h3>
    ${S.guest ? LOCKED_PRICE : `<div class="price">${won(s.min)}<small>원${s.max > s.min ? ' ~' : ''}</small></div>`}
    ${s.stock && s.low ? '<div class="low">재고 적음</div>' : ''}
    ${s.vs.length > 1 ? `<div class="dots">${s.vs.slice(0, 6).map(v => v.image ? `<img src="${thumb(v.image)}" alt="" loading="lazy">` : `<span class="dchip">${esc(String(v.option_name).replace(/\s*\(.+\)\s*$/, ''))}</span>`).join('')}</div>` : ''}
  </a>`;
}

function viewShop() {
  const sellable = S.products.filter(p => inBrand(p) && S.variants.some(v => v.product_id === p.id));
  const SPECIAL = { NEW: ['NEW 신상품', p => p.is_new], BEST: ['BEST 베스트', p => p.is_best] };
  const match = (p, c) => c === '전체' || (SPECIAL[c] ? SPECIAL[c][1](p) : p.category === c);
  const count = c => sellable.filter(p => match(p, c)).length;
  const label = c => SPECIAL[c] ? SPECIAL[c][0] : c;
  const cats = ['전체', ...Object.keys(SPECIAL).filter(c => count(c)), ...new Set(sellable.map(p => p.category).filter(Boolean))];
  if (!cats.includes(S.filter)) S.filter = '전체';
  const list = sellable.filter(p => match(p, S.filter)).sort(byAvail);   // 바로 출고 → 입고 예정 → 품절
  const st = S.settings;
  app().innerHTML = `
  <div class="page-head">
    <div><div class="eyebrow">Products · ${sellable.length}</div><h1>${S.filter === '전체' ? '전체 상품' : esc(label(S.filter))}</h1></div>
    <div class="small mut">${list.length}개 상품</div>
  </div>
  <div class="shop-layout">
    <aside class="side">
      <h4>카테고리</h4>
      <ul class="cats">${cats.map(c => `<li><button class="${c === S.filter ? 'on' : ''} ${SPECIAL[c] ? 'sp-' + c.toLowerCase() : ''}" data-cat="${esc(c)}"><span>${esc(label(c))}</span><span class="n">${count(c)}</span></button></li>`).join('')}</ul>
      ${S.guest ? `<h4>딜러 회원 안내</h4><div class="brief"><div>공급가 확인과 주문은 <b>가입 승인 후</b> 이용할 수 있어요.</div><a class="btn pri sm block" href="#/signup" style="margin-top:10px">가입 신청</a></div>` : `
      <h4>주문 안내</h4>
      <div class="brief">
        <div class="bh">배송비</div>
        ${st.free_shipping_over ? `<div><b class="acc">${won(st.free_shipping_over)}원 이상</b> 무료배송</div>` : ''}
        <div>${st.free_shipping_over ? '그 외 ' : ''}${st.shipping_fee ? `${won(st.shipping_fee)}원` : '무료'}</div>
      </div>
      <div class="brief">
        <div class="bh">출고</div>
        ${cutoffText(st.same_day_cutoff) ? `<div><b class="acc">${cutoffText(st.same_day_cutoff)} 이전</b> 입금 확인분<br>당일 출고</div>` : '<div>무통장 입금 확인 후 출고</div>'}
        <div>입금 기한 주문 후 ${st.pay_deadline_days || 3}일</div>
      </div>
      <p class="brief-note">공급가는 VAT 포함입니다</p>`}
    </aside>
    <div>
      ${S.guest ? GUEST_BAR : ''}
      <div class="m-brief">${[st.free_shipping_over ? `<b>${won(st.free_shipping_over)}원 이상</b> 무료배송` : '', cutoffText(st.same_day_cutoff) ? `<b>${cutoffText(st.same_day_cutoff)} 이전</b> 입금 확인분 당일 출고` : ''].filter(Boolean).map(x => `<div>${x}</div>`).join('')}</div>
      <div class="filters">${cats.map(c => `<button class="chip ${c === S.filter ? 'on' : ''}" data-cat="${esc(c)}">${esc(label(c))}</button>`).join('')}</div>
      <div class="grid">${list.map(productCard).join('')}</div>
    </div>
  </div>`;
  $$('[data-cat]').forEach(b => b.onclick = () => { S.filter = b.dataset.cat; viewShop(); });
}

// ---------------------------------------------------------------- 홈
// 홈: 네이버 스토어처럼 — 카테고리 줄 · 꽉 찬 배너 · 인기 아이템 · 색상별로 풀어 보여 주는 전체상품
const CAT_GROUPS = [
  ['디스플레이', ['디스플레이']],
  ['수납·콘솔', ['센터 콘솔', '뒷좌석']],
  ['시트', ['시트']],
  ['외장·도어', ['외장', '도어']],
  ['키 케이스', ['스마트키']],
  ['기타', []],
];
const groupOf = p => (CAT_GROUPS.find(([, cs]) => cs.includes(p.category)) || CAT_GROUPS[CAT_GROUPS.length - 1])[0];
// 인기 아이템 기본 순서 (없는 상품은 관리자 순서대로): [상품번호, 대표 색]
const POP_ORDER = [[1, 'HD 클리어'], [13, '실버'], [10, '화이트'], [5, '화이트'], [8, '퍼플'], [11, '오렌지'], [7, '패드 조합형'], [3, '투명 + 실버 키링'], [2, '블랙'], [12, '블랙']];
const SORTS = [['rec', '추천순'], ['low', '낮은 가격순'], ['high', '높은 가격순'], ['new', '최신 등록순']];

// 소비자가(권장가)가 딜러가보다 높으면 할인율 (네이버처럼 소비자가 취소선 + 할인율 + 딜러가)
const offPct = v => v && v.retail_price > v.price ? Math.floor((v.retail_price - v.price) / v.retail_price * 100) : 0;

// 옵션이 색상이 아닌 상품(마감·구성 조합)은 카드 하나로만 보이고, 상품 페이지에서 고름 (14 블랙 엠블럼)
const ONE_CARD = new Set([14]);
const oneCardPick = vs => { const by = (a, b) => (!a.stock - !b.stock) || (a.sort ?? 0) - (b.sort ?? 0); return [...vs].sort(by)[0]; };
const GUEST_VP = '<div class="vp vlock"><span class="blur" aria-hidden="true">00,000원</span><small>회원 전용가</small></div>';
// 색상(옵션) 하나 = 카드 하나. 누르면 상품 페이지에서 그 색이 골라진 채로 열림
function preCard(p) {
  const { min, max, vs } = productSummary(p);
  return `
  <a class="vcard" href="#/p/${p.id}">
    <div class="ph"><img src="${thumb(p.image)}" alt="" loading="lazy"><span class="vtag">공동구매</span></div>
    <div class="vn">${esc(p.name)}</div>
    ${vs.length > 1 ? `<div class="vo">옵션 ${vs.length}개 중 선택</div>` : ''}
    ${S.guest ? GUEST_VP : `<div class="vp">${won(min)}<small>원${max > min ? '~' : ''}</small></div>${preBar(p)}`}
  </a>`;
}
function variantCard(v) {
  const p = product(v.product_id), st = statusOf(p), one = ONE_CARD.has(p.id);
  const all = one ? S.variants.filter(x => x.product_id === p.id) : [v];
  const out = one ? !all.some(x => x.stock) : !v.stock, soon = out && st === 'soon';
  if (one) { const live = all.filter(x => x.stock), base = live.length ? live : all, lo = base.reduce((a, b) => (b.price < a.price ? b : a));
    return `
  <a class="vcard ${out ? 'out' : ''}" href="#/p/${p.id}">
    <div class="ph"><img src="${thumb(p.image)}" alt="" loading="lazy">${out ? `<span class="vtag">${soon ? esc(arrivalLabel(p)) : '품절'}</span>` : p.is_best ? '<span class="vtag best">BEST</span>' : ''}</div>
    <div class="vn">${esc(p.name)}</div>
    <div class="vo">옵션 ${all.length}개 중 선택</div>
    ${S.guest ? GUEST_VP : `<div class="vp">${won(lo.price)}<small>원~</small></div>`}
  </a>`; }
  return `
  <a class="vcard ${out ? 'out' : ''}" href="#/p/${p.id}?v=${v.id}">
    <div class="ph"><img src="${thumb(v.image || p.image)}" alt="" loading="lazy">${out ? `<span class="vtag">${soon ? esc(arrivalLabel(p)) : '품절'}</span>` : p.is_best ? '<span class="vtag best">BEST</span>' : ''}</div>
    <div class="vn">${esc(p.name)}</div>
    ${p.variants_n > 1 ? `<div class="vo">${esc(v.option_name)}</div>` : ''}
    ${S.guest ? GUEST_VP : `${offPct(v) ? `<div class="vr"><s>${won(v.retail_price)}원</s></div>` : ''}
    <div class="vp">${offPct(v) ? `<em>${offPct(v)}%</em>` : ''}${won(v.price)}<small>원</small></div>`}
  </a>`;
}

function viewHome() {
  const sellable = S.products.filter(p => inBrand(p) && S.variants.some(v => v.product_id === p.id));
  sellable.forEach(p => p.variants_n = S.variants.filter(v => v.product_id === p.id).length);
  const groups = CAT_GROUPS.filter(([g]) => sellable.some(p => groupOf(p) === g)).map(([g]) => g);
  const hc = groups.includes(S.homeCat) ? S.homeCat : '전체';
  const st = S.settings, tiers = tierText(st), cut = cutoffText(st.same_day_cutoff);
  const info = [st.free_shipping_over ? `<b>${won(st.free_shipping_over)}원 이상</b> 무료배송` : '', tiers ? `수량 할인 <b>${tiers}</b>` : '', cut ? `<b>${cut}</b> 입금 확인분 당일 출고` : ''].filter(Boolean);
  const bs = (S.banners || []).filter(inBrand);
  // 전체상품: 색상별 카드
  const vlist = S.variants.filter(v => { const p = product(v.product_id); return p && !p.preorder && sellable.includes(p) && (hc === '전체' || groupOf(p) === hc); });
  const pres = sellable.filter(p => p.preorder && (hc === '전체' || groupOf(p) === hc));
  ONE_CARD.forEach(id => { const mine = vlist.filter(v => v.product_id === id); if (mine.length > 1) { const keep = oneCardPick(mine); for (let i = vlist.length - 1; i >= 0; i--) if (vlist[i].product_id === id && vlist[i] !== keep) vlist.splice(i, 1); } });
  const so = SORTS.some(([k]) => k === S.homeSort) ? S.homeSort : 'rec';
  const rank = v => { const p = product(v.product_id); return [v.stock ? 0 : 1, p.is_best ? 0 : 1, p.sort ?? 0, v.sort ?? 0]; };
  const cmp = (a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
  vlist.sort(so === 'low' ? (a, b) => (!a.stock - !b.stock) || a.price - b.price || cmp(a, b)
    : so === 'high' ? (a, b) => (!a.stock - !b.stock) || b.price - a.price || cmp(a, b)
    : so === 'new' ? (a, b) => (!a.stock - !b.stock) || String(product(b.product_id).created_at || '').localeCompare(String(product(a.product_id).created_at || '')) || cmp(a, b)
    : cmp);
  // 인기 아이템: 상품마다 대표 색 하나 · BEST 표시한 상품 먼저, 그다음 네이버 스토어 인기 순서 · 최대 10개 (패키지 카드 포함)
  const popKits = S.guest ? [] : (S.kits || []).filter(k => k.pop_before && kitInfo(k).ok && kitInBrand(k));
  const pr = p => { const i = POP_ORDER.findIndex(([id]) => id === p.id); return i < 0 ? 99 : i; };
  const pop = [...sellable].sort((a, b) => (b.is_best ? 1 : 0) - (a.is_best ? 1 : 0) || STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)] || pr(a) - pr(b) || (a.sort ?? 0) - (b.sort ?? 0))
    .map(p => { const vs = S.variants.filter(v => v.product_id === p.id).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)); const want = (POP_ORDER.find(([id]) => id === p.id) || [])[1];
      return vs.find(v => v.stock && v.option_name === want) || vs.find(v => v.stock) || null; })
    .filter(Boolean).slice(0, 10 - popKits.length);
  // 패키지는 지정한 상품(pop_before) 카드 바로 앞에
  const popHtml = pop.map(v => popKits.filter(k => k.pop_before === v.product_id).map(kitCard).join('') + variantCard(v)).join('');
  app().innerHTML = `
  <div class="catbar"><div class="catbar-in">${['전체', ...groups].map(g => `<button type="button" class="${g === hc ? 'on' : ''}" data-hcat="${esc(g)}">${esc(g)}</button>`).join('')}${S.brands.length > 1 ? `<button type="button" class="swb" data-swb>${esc(brandLabel())} · 바꾸기</button>` : ''}</div></div>
  ${bs.length ? `<div class="hero wide">
    <div class="hero-track" id="hero">${bs.map(b => `<a class="hero-slide" ${b.link === '#/products' ? 'href="#/" data-toall' : b.link ? `href="${esc(b.link)}"` : ''}><picture>${b.image_mobile_url ? `<source media="(max-width:860px)" srcset="${esc(b.image_mobile_url)}">` : ''}<img src="${esc(b.image_url)}" alt="${esc(b.title || '')}"></picture></a>`).join('')}</div>
    ${bs.length > 1 ? `<button class="hero-nav prev" data-hn="-1" aria-label="이전 배너">‹</button><button class="hero-nav next" data-hn="1" aria-label="다음 배너">›</button>
    <div class="hero-dots">${bs.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}
  </div>` : ''}
  ${info.length ? `<div class="home-strip">${info.map(x => `<span>${x}</span>`).join('')}</div>` : ''}
  ${S.guest ? `<div style="margin-top:22px">${GUEST_BAR}</div>` : ''}
  ${kitsSection()}
  ${hc === '전체' && pop.length ? `<section class="hsec"><h2 class="hs-t">${esc(brandLabel())} 인기 아이템</h2><div class="vgrid">${popHtml}</div></section>` : ''}
  ${vlist.length || !pres.length ? `<section class="hsec all-h"><h2 class="hs-t">${hc === '전체' ? '전체상품' : esc(hc)} <em>${vlist.length}</em></h2>
    <div class="hs-sort">${SORTS.filter(([k]) => !S.guest || k === 'rec' || k === 'new').map(([k, l]) => `<button type="button" class="${k === so ? 'on' : ''}" data-hsort="${k}">${k === so ? '✓ ' : ''}${l}</button>`).join('')}</div>
    <div class="vgrid">${vlist.map(variantCard).join('') || '<div class="empty">상품이 없습니다.</div>'}</div>
  </section>` : ''}
  ${pres.length ? `<section class="hsec pre-h ${vlist.length ? '' : 'all-h'}"><h2 class="hs-t">공동구매 <em>${pres.length}</em></h2>
    <p class="pre-lead">결제 없이 수량만 먼저 신청해 주세요. 목표 수량이 모이면 확정 안내를 드리고, 입금 확인 후 발주합니다. 발주부터 약 2주 걸려요.</p>
    <div class="vgrid">${pres.map(preCard).join('')}</div></section>` : ''}`;
  const keep = fn => () => { const y = scrollY; fn(); viewHome(); scrollTo(0, y); };
  $$('[data-hcat]').forEach(b => b.onclick = () => { S.homeCat = b.dataset.hcat; viewHome(); $('.all-h')?.scrollIntoView({ block: 'start' }); if (S.homeCat === '전체') scrollTo(0, 0); });
  $$('[data-hsort]').forEach(b => b.onclick = keep(() => { S.homeSort = b.dataset.hsort; }));
  // 배너 '전체 상품 목록' → 같은 화면의 상품 목록으로 부드럽게 이동
  $$('[data-toall]').forEach(a => a.onclick = e => { e.preventDefault(); $('.all-h')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  startHero();
  noticePopup();
}

// 메인 배너: 5초마다 넘김, 손으로 넘기면 잠시 멈춤
function startHero() {
  const el = $('#hero');
  if (!el || el.children.length < 2) return;
  const dots = $$('.hero-dots i');
  let hold = 0;
  const idx = () => Math.round(el.scrollLeft / el.clientWidth);
  const go = i => { hold = Date.now(); el.scrollTo({ left: ((i + el.children.length) % el.children.length) * el.clientWidth, behavior: 'smooth' }); };
  el.addEventListener('scroll', () => dots.forEach((d, i) => d.classList.toggle('on', i === idx())), { passive: true });
  el.addEventListener('touchstart', () => { hold = Date.now(); }, { passive: true });
  $$('[data-hn]').forEach(b => b.onclick = () => go(idx() + +b.dataset.hn));
  const t = setInterval(() => {
    if (!document.body.contains(el)) return clearInterval(t);
    if (!el.clientWidth || Date.now() - hold < 7000) return;
    const n = (idx() + 1) % el.children.length;
    el.scrollTo({ left: n * el.clientWidth, behavior: n ? 'smooth' : 'auto' });
  }, 5000);
}

// 필독 공지 팝업: 접속 후 한 번, '오늘 하루 보지 않기' 지원
function noticePopup() {
  if (S.popShown) return;
  const today = new Date().toLocaleDateString('sv-SE');
  const list = (S.notices || []).filter(n => n.pinned && store('zk_np_' + n.id) !== today);
  if (!list.length) return;
  S.popShown = true;
  const ov = document.createElement('div');
  ov.className = 'ask-ov np-ov';
  ov.innerHTML = `<div class="ask np" role="dialog" aria-modal="true">
    <div class="np-k">공지</div>
    ${list.slice(0, 3).map(n => `<div class="np-item"><h3>${esc(n.title)}</h3><div class="np-body">${esc(n.body || '')}</div><button type="button" class="np-more" hidden>공지 전문 보기 ⌄</button></div>`).join('')}
    <div class="np-btns"><button class="np-today" data-np="today">오늘 하루 보지 않기</button><span class="np-r"><a class="btn sm ghost" href="#/notices" data-np="all">공지 전체 보기</a><button class="btn sm pri" data-np="close">닫기</button></span></div>
  </div>`;
  document.body.appendChild(ov);
  // 길면 아래를 흐리게 + '공지 전문 보기' → 누르면 팝업 안에서 펼침 (휴대폰은 스크롤바가 안 보여서)
  $$('.np-item', ov).forEach(it => {
    const body = $('.np-body', it), more = $('.np-more', it);
    if (body.scrollHeight > body.clientHeight + 4) { it.classList.add('clip'); more.hidden = false; }
    more.onclick = () => { it.classList.remove('clip'); it.classList.add('open'); more.hidden = true; };
  });
  const close = () => ov.remove();
  ov.onclick = e => { if (e.target === ov) close(); };
  ov.querySelector('[data-np="today"]').onclick = () => { list.forEach(n => store('zk_np_' + n.id, today)); close(); };
  ov.querySelector('[data-np="all"]').onclick = close;
  ov.querySelector('[data-np="close"]').onclick = close;
}

// 지난 주문 그대로 다시 담기 (판매 중·재고 있는 옵션만)
function reorder(orderId) {
  const o = (S.orders || []).find(x => x.id === orderId);
  if (!o) return;
  let added = 0, skipped = [];
  for (const it of o.order_items || []) {
    const v = it.variant_id && variant(it.variant_id);
    const inCart = v ? cartNeed(v.id) : 0;
    const q = v ? Math.min(it.qty, v.stock - inCart) : 0;
    if (v && v.active !== false && q > 0) { addToCart(v.id, q); added += q; if (q < it.qty) skipped.push(`${it.option_name}(${it.qty - q}개 부족)`); }
    else skipped.push(`${it.product_name} ${it.option_name}`);
  }
  toast(added ? `${added}개를 장바구니에 담았습니다${skipped.length ? ` · 제외: ${skipped.join(', ')}` : ''}` : '담을 수 있는 상품이 없습니다 (품절·판매 종료)', 4000);
  if (added) location.hash = '#/cart';
}

// 상단 두 칸: 공지사항 · 내 주문 현황

// 공지 전체
function viewNotices() {
  app().innerHTML = `
  <a class="back" href="#/">← 홈</a>
  <div class="page-head" style="padding-top:16px"><div><div class="eyebrow">Notice · ${S.notices.length}</div><h1>공지사항</h1></div></div>
  ${!S.notices.length ? '<div class="empty">등록된 공지가 없습니다.</div>' : `
  <div class="notices">${S.notices.map((n, i) => `
    <details class="ntc" ${i === 0 ? 'open' : ''}>
      <summary>${n.pinned ? '<span class="must">필독</span>' : ''}<span class="tt">${esc(n.title)}</span><span class="dt">${fmtDT(n.created_at).slice(0, 10)}</span></summary>
      <div class="bd">${esc(n.body || '')}</div>
    </details>`).join('')}</div>`}`;
}

// ---------------------------------------------------------------- 상품 상세
function viewProduct(id, preV) {
  const p = product(+id);
  if (!p) return viewShop();
  if (Date.now() - (store('zk_v_' + p.id) || 0) > 6e5) { store('zk_v_' + p.id, Date.now()); api.logView(p.id).catch(() => {}); }
  const { vs, min, max, status } = productSummary(p);
  const pre = status === 'pre', canPre = pre && !S.guest;
  const canBuy = !S.guest && (status === 'now' || pre);
  const someOut = !S.guest && vs.some(v => !v.stock);
  const asked = () => S.restock?.has(p.id);
  const restockBtn = cls => `<button class="btn ${cls}" data-restock type="button">${asked() ? '✓ 입고 알림 신청됨 (누르면 취소)' : '입고되면 알려주세요'}</button>`;
  const picks = [];          // 고른 옵션들 [{ v, qty }]
  const pics = [...new Set([p.image, ...(p.images || []), ...vs.map(v => v.image)].filter(Boolean))];
  const details = p.detail_images || [];

  app().innerHTML = `
  <a class="back" href="#/products">← 상품 목록</a>
  ${S.guest ? GUEST_BAR : ''}
  <div class="pd">
    <div class="gal">
      <div class="main">
        <div class="slides" id="slides">${pics.map((s, i) => `<img src="${img(s)}" alt="" ${i ? 'loading="lazy"' : ''}>`).join('')}</div>
        ${pics.length > 1 ? `<span class="gcount" id="gcount">1 / ${pics.length}</span>
        <button class="gnav prev" data-g="-1" aria-label="이전 사진">‹</button><button class="gnav next" data-g="1" aria-label="다음 사진">›</button>` : ''}
      </div>
      ${pics.length > 1 ? `<div class="thumbs">${pics.map((s, i) => `<img src="${thumb(s)}" data-i="${i}" class="${i ? '' : 'on'}" alt="" loading="lazy">`).join('')}</div>` : ''}
    </div>
    <div>
      <div class="cat">${esc(p.category || '')} <span class="tags">${statusTag(p, status)}${tagsHtml(p)}</span></div>
      <h1>${esc(p.name)}</h1>
      <p class="sub">${esc(p.subtitle || '')}</p>
      ${S.guest ? `<div class="price locked-pd"><span class="blur" aria-hidden="true">88,000원</span><small>회원 전용가 · 가입 승인 후 공개</small></div>`
        : `<div class="price">${(() => { const mv = vs.find(v => v.price === min); return offPct(mv) ? `<em class="pd-off">${offPct(mv)}%</em>` : ''; })()}<span>${won(min)}원${max > min ? '~' : ''}</span>${(() => { const mv = vs.find(v => v.price === min); return offPct(mv) ? `<s class="pd-rs">${won(mv.retail_price)}원</s>` : ''; })()}${p.unit_note ? `<em class="unit">${esc(p.unit_note)}</em>` : ''}</div>`}
      ${pre ? `<div class="arrive-line"><b>공동구매 상품</b> · 발주부터 인도까지 약 2주</div>` : status === 'now' && p.arrival ? `<div class="arrive-line"><b>${esc(arrivalLabel(p))}</b> · 지금 주문하시면 입고 후 순차 발송돼요</div>`
        : status === 'soon' ? `<div class="arrive-line"><b>${esc(arrivalLabel(p))}</b> · 입고되면 주문할 수 있어요</div>` : status === 'out' ? '<div class="arrive-line out"><b>품절</b> · 재입고 일정은 문의해 주세요</div>' : ''}
      <div class="opt-label"><span>${!canBuy ? '옵션' : '옵션 선택 <span class="mut" style="font-weight:400">· 여러 개 고를 수 있어요</span>'}</span></div>
      <div class="opts ${vs.some(v => v.image) ? '' : 'txtonly'}">${vs.map(v => `
        <button class="opt ${v.image ? '' : 'txt'} ${v.stock || !canBuy || pre ? '' : 'out'}" data-v="${v.id}">
          ${v.image ? `<img src="${thumb(v.image)}" alt="">` : ''}
          <span>${v.image ? esc(v.option_name) : optText(v.option_name)}${v.stock || !canBuy || pre ? '' : `<span class="so">${p.arrival ? '입고 예정' : '품절'}</span>`}${!S.guest && v.price !== min ? `<span class="op">${won(v.price)}원</span>` : ''}</span>
        </button>`).join('')}</div>
      ${S.guest ? `<div class="guest-cta"><b>공급가 확인과 주문은 딜러 회원 전용이에요</b><p>자동차 딜러·장기렌트 파트너라면 가입 신청해 주세요. 승인되면 바로 공급가를 보고 주문할 수 있고, <b>첫 구매 지원금 5,000P</b>도 드려요.</p><div class="gc-btns"><a class="btn pri" href="#/signup">가입 신청</a><a class="btn" href="#/login">로그인</a></div></div>`
      : !canBuy ? `<div class="restock-box"><b>${status === 'soon' ? esc(arrivalLabel(p)) + ' 상품이에요' : '지금은 품절이에요'}</b><p>입고 알림을 신청해 두시면 들어오는 대로 메일로 알려 드릴게요. 예약 주문·선입금은 받지 않아요.</p>${restockBtn('pri block')}</div>` : canPre ? `
      <div class="picks" id="picks"></div>
      <div class="pick-total" id="ptotal"></div>
      <div class="gb-box">
        <div id="gbbar">${preBar(p)}</div>
        <ol><li><b>수량 신청</b>지금은 결제하지 않아요</li><li><b>${won(preMin(p))}${preU(p)} 모이면 확정</b>최종 가격·일정을 메일로 안내</li><li><b>입금 후 발주</b>약 2주 뒤 발송</li></ol>
        <textarea id="gbmemo" rows="2" maxlength="500" placeholder="요청 사항 (선택) · 예) 1월 중순까지 필요해요"></textarea>
        <button class="btn pri block" id="gbgo" type="button">공동구매 신청하기</button>
        <p class="gb-note">가격은 발주 수량에 따라 조금 달라질 수 있어요. 확정 안내를 받은 뒤 진행 여부를 정하시면 됩니다.</p>
        <div id="gbmine"></div>
      </div>` : `
      <div class="picks" id="picks"></div>
      <div class="pick-total" id="ptotal"></div>
      <div class="buy">
        <button class="btn" id="add" style="flex:1">장바구니 담기</button>
        <button class="btn pri" id="buynow" style="flex:1">바로 주문하기</button>
      </div>
      <p class="bulk"><a href="#/inquiries/new?cat=${encodeURIComponent('대량 견적')}&product=${p.id}">재고보다 많이 필요하신가요? <b>대량 견적 문의 →</b></a></p>
      ${someOut ? `<p class="restock-mini">품절된 옵션이 필요하신가요? ${restockBtn('sm ghost')}</p>` : ''}`}
      <ul class="feats">${(p.features || []).map(f => `<li>${esc(f)}</li>`).join('')}</ul>
      ${p.info ? `<table class="pinfo">${p.info.split('\n').filter(Boolean).map(l => { const [k, ...r] = l.split(':'); return r.length ? `<tr><th>${esc(k.trim())}</th><td>${esc(r.join(':').trim())}</td></tr>` : `<tr><td colspan="2">${esc(l)}</td></tr>`; }).join('')}</table>` : ''}
      ${S.settings.ship_info ? `<div class="shipinfo"><b>배송 · 교환 안내</b><div>${esc(pre ? '출고: 발주부터 약 2주 뒤 발송\n' + S.settings.ship_info.split('\n').filter(l => !/^\s*출고/.test(l)).join('\n') : S.settings.ship_info)}</div></div>` : ''}
    </div>
  </div>
  ${details.length ? `
  <section class="detail-sec">
    <div class="detail-h">상품 상세정보</div>
    <div class="detail-imgs">${details.map(d => `<img src="${img(d)}" alt="" loading="lazy">`).join('')}</div>
  </section>` : ''}
  <div class="mbar" id="mbar"><div class="mt" id="mtotal"></div>${pre ? '<button class="btn pri" id="mbuy" style="flex:2">공동구매 신청</button>' : '<button class="btn" id="madd">담기</button><button class="btn pri" id="mbuy">바로 주문</button>'}</div>`;

  const inCart = v => pre ? 0 : cartNeed(v.id);
  const avail = v => pre ? 9999 : Math.max(0, v.stock - inCart(v));
  const cartQtyOfProduct = () => pre ? 0 : cartCalc(getCart()).pq[p.id] || 0;
  const render = () => {
    const pq = picks.reduce((a, x) => a + x.qty, 0) + cartQtyOfProduct();
    const rate = pre ? 0 : rateFor(pq, S.settings);
    $$('.opt').forEach(b => b.classList.toggle('on', picks.some(x => x.v.id === +b.dataset.v)));
    $('#picks').innerHTML = picks.map((x, i) => `
      <div class="pick">
        <div class="pn">${esc(x.v.option_name)}<small>${inCart(x.v) ? `장바구니에 ${inCart(x.v)}개 있음 · ` : ''}${pre ? `${won(x.v.price)}원` : `재고 ${x.v.stock}`}${x.v.min_qty > 1 ? ` · 최소 ${x.v.min_qty}개` : ''}</small></div>
        <div class="qty"><button data-pq="${i}" data-d="-1" aria-label="수량 감소">−</button><input data-pi="${i}" value="${x.qty}" inputmode="numeric"><button data-pq="${i}" data-d="1" aria-label="수량 증가">+</button></div>
        <div class="pp num">${rate ? `<s>${won(x.v.price * x.qty)}</s>` : ''}${won(unitPrice(x.v.price, rate) * x.qty)}원</div>
        <button class="px" data-px="${i}" aria-label="삭제">×</button>
      </div>`).join('');
    const n = picks.reduce((a, x) => a + x.qty, 0), sum = picks.reduce((a, x) => a + x.qty * unitPrice(x.v.price, rate), 0);
    const next = !pre && tiersOf(S.settings).find(t => t.min > pq);
    $('#ptotal').innerHTML = picks.length
      ? `<span>총 수량 <b class="num">${n}</b>개${rate ? ` <em class="disc">${rate}% 할인 적용</em>` : next ? ` <span class="mut small">· ${next.min - pq}개 더 담으면 ${next.rate}% 할인</span>` : ''}</span><span class="tp">${pre ? '<small>예상 </small>' : ''}${won(sum)}<small>원</small></span>`
      : '<span class="pick-hint">↑ 위에서 옵션을 골라 주세요</span>';
    $('#mbar').classList.toggle('show', picks.length > 0);   // 휴대폰 하단 주문 바: 옵션을 고른 뒤에만
    $('#mtotal').innerHTML = picks.length ? `<b class="num">${won(sum)}원</b><small>${n}개${rate ? ` · ${rate}% 할인` : ''}</small>` : '<small>옵션을 골라 주세요</small>';
    if (pre) $('#gbgo').disabled = !picks.length;
    else { $('#add').disabled = $('#buynow').disabled = !picks.length; $('#madd').disabled = !picks.length; }
    $$('[data-pq]').forEach(b => b.onclick = () => setQ(+b.dataset.pq, picks[+b.dataset.pq].qty + +b.dataset.d));
    $$('[data-pi]').forEach(inp => inp.onchange = () => setQ(+inp.dataset.pi, parseInt(inp.value) || 1));
    $$('[data-px]').forEach(b => b.onclick = () => { picks.splice(+b.dataset.px, 1); render(); });
  };
  const setQ = (i, q) => {
    const x = picks[i], lo = x.v.min_qty || 1, hi = avail(x.v);
    if (q > hi && !pre) toast(`${x.v.option_name}: 더 담을 수 있는 재고가 ${hi}개입니다`);
    x.qty = Math.max(lo, Math.min(q, hi));
    render();
  };
  const pick = v => {
    if (!canBuy) { if (v.image) goSlide(pics.indexOf(v.image)); return; }   // 비회원·입고 예정: 사진만 보여줌
    if (!v.stock && !pre) return toast('품절된 옵션입니다');
    if (!avail(v)) return toast('이미 재고만큼 장바구니에 담겨 있습니다');
    if (!picks.some(x => x.v.id === v.id)) picks.push({ v, qty: Math.min(v.min_qty || 1, avail(v)) });
    if (v.image) goSlide(pics.indexOf(v.image));
    render();
  };
  const commit = () => {
    picks.forEach(x => addToCart(x.v.id, x.qty));
    const n = picks.reduce((a, x) => a + x.qty, 0);
    picks.length = 0;
    return n;
  };
  $$('.opt').forEach(b => b.onclick = () => pick(variant(+b.dataset.v)));
  // 대표 사진: 스와이프(모바일) · 화살표/썸네일(PC)
  const sl = $('#slides');
  let cur = 0;
  function goSlide(i, smooth = true) {
    if (i < 0 || i >= pics.length) return;
    sl.scrollTo({ left: i * sl.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  }
  sl.addEventListener('scroll', () => {
    const i = Math.round(sl.scrollLeft / sl.clientWidth);
    if (i === cur) return;
    cur = i;
    if ($('#gcount')) $('#gcount').textContent = `${i + 1} / ${pics.length}`;
    $$('.thumbs img').forEach(x => x.classList.toggle('on', +x.dataset.i === i));
  }, { passive: true });
  $$('.thumbs img').forEach(t => t.onclick = () => goSlide(+t.dataset.i));
  $$('.gnav').forEach(b => b.onclick = () => goSlide((cur + +b.dataset.g + pics.length) % pics.length));
  // 입고 알림 신청 / 취소
  $$('[data-restock]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try {
      if (asked()) { await api.delRestock(p.id); S.restock.delete(p.id); toast('입고 알림 신청을 취소했습니다'); }
      else { await api.addRestock(p.id); (S.restock = S.restock || new Set()).add(p.id); toast('입고되면 메일로 알려 드릴게요'); }
      $$('[data-restock]').forEach(x => x.textContent = asked() ? '✓ 입고 알림 신청됨 (누르면 취소)' : '입고되면 알려주세요');
    } catch (e) { toast(errMsg(e)); }
    b.disabled = false;
  });
  if (!canBuy) return;
  if (pre) {
    const drawMine = () => {
      const l = (S.pre?.mine || []).filter(r => r.product_id === p.id && r.status !== 'cancelled' && r.status !== 'done');
      $('#gbbar').innerHTML = preBar(p);
      $('#gbmine').innerHTML = l.length ? `<h4>내 신청</h4><ul>${l.map(r => `<li><span>${esc(r.option_name)} <b>${won(r.qty)}개</b></span><em>${PRE_ST[r.status]}</em>${r.status === 'requested' ? `<button type="button" data-gbx="${r.id}">취소</button>` : ''}</li>`).join('')}</ul>` : '';
      $$('[data-gbx]').forEach(b => b.onclick = async () => {
        if (!await ask('이 신청을 취소할까요?', { ok: '신청 취소', danger: true })) return;
        try { await api.cancelPreorder(+b.dataset.gbx); S.pre = await api.preorders(); drawMine(); toast('신청을 취소했습니다'); } catch (e) { toast(errMsg(e), 4000); }
      });
    };
    const go = async () => {
      if (!picks.length) return $('.opts').scrollIntoView({ behavior: 'smooth', block: 'center' });
      const n = picks.reduce((a, x) => a + x.qty, 0);
      if (!await ask(`${p.name}\n${picks.map(x => `${x.v.option_name} ${x.qty}개`).join('\n')}\n\n총 ${won(n)}개를 신청할까요? 지금은 결제하지 않습니다.`, { ok: '신청하기' })) return;
      const bs = [$('#gbgo'), $('#mbuy')]; bs.forEach(b => b.disabled = true);
      try {
        await api.requestPreorder(picks.map(x => ({ variant_id: x.v.id, qty: x.qty })), $('#gbmemo').value.trim());
        picks.length = 0; $('#gbmemo').value = ''; S.inquiries = null;
        S.pre = await api.preorders().catch(() => S.pre);
        toast('신청했습니다. 공동구매가 모이면 메일로 안내해 드릴게요.', 4000);
      } catch (e) { toast(errMsg(e), 4000); }
      bs.forEach(b => b.disabled = false); drawMine(); render();
    };
    $('#gbgo').onclick = $('#mbuy').onclick = go;
    drawMine();
    const pv = preV && vs.find(v => v.id === +preV);
    if (pv) pick(pv); else if (vs.length === 1) pick(vs[0]);
    render();
    return;
  }
  $('#add').onclick = $('#madd').onclick = () => { const n = commit(); toast(`${n}개를 장바구니에 담았습니다`); render(); };
  $('#buynow').onclick = () => { commit(); location.hash = '#/cart'; };
  $('#mbuy').onclick = () => { if (!picks.length) return $('.opts').scrollIntoView({ behavior: 'smooth', block: 'center' }); commit(); location.hash = '#/cart'; };
  const pv = preV && vs.find(v => v.id === +preV);
  if (pv && pv.stock) pick(pv);                        // 홈에서 누른 색상을 미리 선택
  else if (pv && pv.image) goSlide(pics.indexOf(pv.image), false);
  else if (vs.length === 1 && vs[0].stock) pick(vs[0]);   // 옵션이 하나뿐이면 바로 선택
  render();
}

// ---------------------------------------------------------------- 패키지
// 패키지 칸 정보: 상품 · 옵션(순서대로) · 칸 최저가
function kitInfo(k) {
  const slots = (k.slots || []).map(sl => {
    const ps = slotPids(sl).map(product).filter(Boolean), vs = kitSlotVs(sl);
    return { ...sl, p: ps[0], ps, vs, min: vs.length ? Math.min(...vs.map(v => v.price)) : 0 };
  });
  const ok = slots.length && slots.every(x => x.ps.length && x.vs.length);
  const minSum = slots.reduce((a, x) => a + x.min, 0);
  const maxSum = slots.reduce((a, x) => a + (x.vs.length ? Math.max(...x.vs.map(v => v.price)) : 0), 0);
  const inStock = ok && slots.every(x => x.vs.some(v => v.stock > 0));
  return { slots, ok, minSum, maxSum, inStock };
}

// 인기 아이템 줄에 끼우는 패키지 카드 (상품 카드와 같은 모양)
function kitCard(k) {
  const I = kitInfo(k);
  return `
  <a class="vcard ${I.inStock ? '' : 'out'}" href="#/kit/${k.id}">
    <div class="ph"><img src="${thumb(k.image)}" alt="" loading="lazy">${I.inStock ? '<span class="vtag kit">패키지</span>' : '<span class="vtag">품절</span>'}</div>
    <div class="vn">${esc(k.name)}</div>
    <div class="vo">${k.slots.length}종 구성</div>
    <div class="vr"><s>${won(I.minSum)}원</s></div>
    <div class="vp"><em>${k.discount_rate}%</em>${won(kitPrice(I.minSum, k))}<small>원${I.maxSum > I.minSum ? '~' : ''}</small></div>
  </a>`;
}

function kitsSection() {
  if (S.guest || !(S.kits || []).length) return '';
  const cards = S.kits.filter(k => !k.pop_before && kitInBrand(k)).map(k => {
    const I = kitInfo(k);
    if (!I.ok) return '';
    return `
    <a class="kit-card" href="#/kit/${k.id}">
      <div class="kc-ph"><img src="${thumb(k.image)}" alt="" loading="lazy">${I.inStock ? '' : '<span class="soldout">품절</span>'}</div>
      <div class="kc-bd">
        <span class="kit-tag">패키지 · ${k.slots.length}종</span>
        <h3>${esc(k.name)}</h3>
        <p>${esc(k.subtitle || '')}</p>
        <ol>${I.slots.map(x => `<li>${x.ps.length > 1 ? `${esc(x.label.replace(/\s*\(.*\)$/, ''))} <em class="kc-pick">택1</em>` : esc(x.label)}</li>`).join('')}</ol>
        <div class="kc-price"><s>${won(I.minSum)}원</s><b>${won(kitPrice(I.minSum, k))}원${I.maxSum > I.minSum ? '~' : ''}</b><em>낱개보다 ${k.discount_rate}% 할인</em></div>
      </div>
    </a>`;
  }).join('');
  return cards.trim() ? `<div class="sec-h big tagged"><div><h2>출고 패키지</h2><p>딜러 출고 선물로 많이 찾는 구성 · 칸마다 옵션을 골라 한 번에 담아요</p></div></div><div class="kit-row">${cards}</div>` : '';
}

function viewKit(id) {
  const k = kit(+id);
  if (!k) return viewHome();
  const I = kitInfo(k);
  if (!I.ok) { app().innerHTML = `<a class="back" href="#/products">← 상품 목록</a><div class="empty">이 패키지는 지금 준비 중이에요.</div>`; return; }
  S.kitSel = S.kitSel || {};
  // 칸마다 기본 옵션: 지난번 고른 것 → 재고 있는 첫 옵션
  const sel = I.slots.map((x, i) => { const prev = S.kitSel[k.id]?.[i]; return x.vs.find(v => v.id === prev && v.stock) || x.vs.find(v => v.stock) || x.vs[0]; });
  let qty = S.kitQty?.[k.id] || 1;
  const pics = [...new Set([k.image, ...(k.images || []), ...I.slots.map(x => x.p.image)].filter(Boolean))];
  const avail = () => Math.min(...sel.map(v => Math.max(0, v.stock - cartNeed(v.id))));

  app().innerHTML = `
  <a class="back" href="#/products">← 상품 목록</a>
  <div class="pd">
    <div class="gal">
      <div class="main">
        <div class="slides" id="slides">${pics.map((src, i) => `<img src="${img(src)}" alt="" ${i ? 'loading="lazy"' : ''}>`).join('')}</div>
        ${pics.length > 1 ? `<span class="gcount" id="gcount">1 / ${pics.length}</span>
        <button class="gnav prev" data-g="-1" aria-label="이전 사진">‹</button><button class="gnav next" data-g="1" aria-label="다음 사진">›</button>` : ''}
      </div>
      ${pics.length > 1 ? `<div class="thumbs">${pics.map((src, i) => `<img src="${thumb(src)}" data-i="${i}" class="${i ? '' : 'on'}" alt="" loading="lazy">`).join('')}</div>` : ''}
    </div>
    <div>
      <div class="cat">패키지 <span class="tags"><span class="tagb kit">${k.slots.length}종 구성</span></span></div>
      <h1>${esc(k.name)}</h1>
      <p class="sub">${esc(k.subtitle || '')}</p>
      <div class="price"><span>${won(kitPrice(I.minSum, k))}원${I.maxSum > I.minSum ? '~' : ''}</span></div>
      <div class="kit-save">낱개 합계 <s>${won(I.minSum)}원</s> → <b>패키지 ${k.discount_rate}% 할인</b></div>
      ${I.slots.map((x, i) => `
      <div class="kit-step">
        <div class="opt-label"><span><b class="ks-n">${i + 1}</b>${esc(x.label)} <a class="ks-more" href="#/p/${product(sel[i].product_id).id}">상품 보기 →</a></span></div>
        ${x.ps.length > 1 ? `<div class="kit-prods">${x.ps.map(pp => `<button type="button" class="${pp.id === sel[i].product_id ? 'on' : ''}" data-kp="${i}" data-pid="${pp.id}"><img src="${thumb(pp.image)}" alt=""><span>${esc(pp.name)}</span></button>`).join('')}</div>` : ''}
        <div class="opts ${x.vs.some(v => v.image) ? '' : 'txtonly'}">${x.vs.filter(v => v.product_id === sel[i].product_id).map(v => `
          <button class="opt ${v.image ? '' : 'txt'} ${v.stock ? '' : 'out'}" data-s="${i}" data-v="${v.id}">
            ${v.image ? `<img src="${thumb(v.image)}" alt="">` : ''}
            <span>${v.image ? esc(v.option_name) : optText(v.option_name)}${v.stock ? '' : '<span class="so">품절</span>'}${v.price > x.min ? `<span class="op">+${won(v.price - x.min)}원</span>` : ''}</span>
          </button>`).join('')}</div>
      </div>`).join('')}
      <div class="kit-sum" id="ksum"></div>
      <div class="buy">
        <button class="btn" id="add" style="flex:1">장바구니 담기</button>
        <button class="btn pri" id="buynow" style="flex:1">바로 주문하기</button>
      </div>
      <ul class="feats">${(k.features || []).map(f => `<li>${esc(f)}</li>`).join('')}</ul>
      ${S.settings.ship_info ? `<div class="shipinfo"><b>배송 · 교환 안내</b><div>${esc(S.settings.ship_info)}</div></div>` : ''}
    </div>
  </div>
  ${(k.intro_images || []).length ? `<section class="detail-sec kit-intro">
    <div class="detail-h">${esc(k.intro_title || '이렇게 같이 써요')}</div>
    <div class="detail-imgs">${k.intro_images.map(d => `<img src="${img(d)}" alt="" loading="lazy">`).join('')}</div>
  </section>` : ''}
  <section class="detail-sec">
    <div class="detail-h">구성품 상세정보</div>
    ${I.slots.map((x, i) => x.ps.map((pp, j) => `
      <details class="kit-det">
        <summary><b><i class="ks-n">${i + 1}</i>${esc(pp.name)}${x.ps.length > 1 ? ' <span class="mut">(택1)</span>' : ''}</b><span class="kd-tg">상세 정보 펼쳐보기</span></summary>
        <div class="detail-imgs">${(pp.detail_images || []).map(d => `<img src="${img(d)}" alt="" loading="lazy">`).join('') || `<img src="${img(pp.image)}" alt="" loading="lazy">`}</div>
        <a class="kd-more" href="#/p/${pp.id}">상품 페이지로 가기 →</a>
      </details>`).join('')).join('')}
  </section>
  <div class="mbar show" id="mbar"><div class="mt" id="mtotal"></div><button class="btn" id="madd">담기</button><button class="btn pri" id="mbuy">바로 주문</button></div>`;

  const render = () => {
    S.kitSel[k.id] = sel.map(v => v.id);
    (S.kitQty = S.kitQty || {})[k.id] = qty;
    $$('.opt').forEach(b => b.classList.toggle('on', sel[+b.dataset.s]?.id === +b.dataset.v));
    $$('.kd-tg').forEach(t => t.textContent = t.closest('details').open ? '접기' : '상세 정보 펼쳐보기');
    const lst = sel.reduce((a, v) => a + v.price, 0), kp = kitPrice(lst, k), out = sel.some(v => !v.stock), hi = avail();
    $('#ksum').innerHTML = `
      <div class="ks-list">${sel.map((v, i) => `<div><span>${esc(I.slots[i].ps.length > 1 ? product(v.product_id).name : I.slots[i].label)} · <b>${esc(v.option_name)}</b></span><span class="num">${won(v.price)}원</span></div>`).join('')}</div>
      <div class="ks-foot">
        <div class="qty"><button data-kq="-1" aria-label="수량 감소">−</button><input id="kqty" value="${qty}" inputmode="numeric"><button data-kq="1" aria-label="수량 증가">+</button></div>
        <div class="ks-tot"><s>${won(lst * qty)}원</s><b>${won(kp * qty)}<small>원</small></b></div>
      </div>
      ${out ? '<div class="warn">품절된 구성품이 있어요. 다른 옵션을 골라 주세요.</div>' : !hi ? '<div class="warn">이미 재고만큼 장바구니에 담겨 있어요.</div>' : `<div class="small mut">한 번에 최대 ${hi}세트까지 담을 수 있어요 · 수량 할인(같은 상품 30개↑)도 함께 적용돼요</div>`}`;
    $('#mtotal').innerHTML = `<b class="num">${won(kp * qty)}원</b><small>${qty}세트 · 패키지 할인</small>`;
    $('#add').disabled = $('#buynow').disabled = $('#madd').disabled = $('#mbuy').disabled = out || !hi;
    $$('[data-kq]').forEach(b => b.onclick = () => setQ(qty + +b.dataset.kq));
    $('#kqty').onchange = e => setQ(parseInt(e.target.value) || 1);
  };
  const setQ = q => { const hi = Math.max(1, avail()); if (q > hi) toast(`더 담을 수 있는 수량은 ${hi}세트입니다`); qty = Math.max(1, Math.min(q, hi)); render(); };
  $$('.opt').forEach(b => b.onclick = () => {
    const v = variant(+b.dataset.v);
    if (!v.stock) return toast('품절된 옵션입니다');
    sel[+b.dataset.s] = v;
    if (v.image && pics.includes(v.image)) goSlide(pics.indexOf(v.image));
    qty = Math.max(1, Math.min(qty, avail() || 1));
    render();
  });
  // 택1 칸: 상품을 바꾸면 그 상품의 첫 옵션으로 바꾸고 다시 그림
  $$('[data-kp]').forEach(b => b.onclick = () => {
    const i = +b.dataset.kp, pid = +b.dataset.pid, vs = I.slots[i].vs.filter(v => v.product_id === pid);
    sel[i] = vs.find(v => v.stock) || vs[0];
    S.kitSel[k.id] = sel.map(v => v.id);
    const y = scrollY; viewKit(k.id); scrollTo(0, y);
  });
  const commit = () => { addKitToCart(k.id, sel.map(v => v.id), qty); const n = qty; qty = 1; S.kitQty[k.id] = 1; return n; };
  $('#add').onclick = $('#madd').onclick = () => { const n = commit(); toast(`패키지 ${n}세트를 장바구니에 담았습니다`); render(); };
  $('#buynow').onclick = $('#mbuy').onclick = () => { commit(); location.hash = '#/cart'; };
  // 사진: 스와이프 · 화살표 · 썸네일
  const sl = $('#slides');
  let cur = 0;
  function goSlide(i) { if (i >= 0 && i < pics.length) sl.scrollTo({ left: i * sl.clientWidth, behavior: 'smooth' }); }
  sl.addEventListener('scroll', () => {
    const i = Math.round(sl.scrollLeft / sl.clientWidth);
    if (i === cur) return;
    cur = i;
    if ($('#gcount')) $('#gcount').textContent = `${i + 1} / ${pics.length}`;
    $$('.thumbs img').forEach(x => x.classList.toggle('on', +x.dataset.i === i));
  }, { passive: true });
  $$('.thumbs img').forEach(t => t.onclick = () => goSlide(+t.dataset.i));
  $$('.gnav').forEach(b => b.onclick = () => goSlide((cur + +b.dataset.g + pics.length) % pics.length));
  $$('.kit-det').forEach(dt => dt.ontoggle = () => { $('.kd-tg', dt).textContent = dt.open ? '접기' : '상세 정보 펼쳐보기'; });
  render();
}

// ---------------------------------------------------------------- 쿠폰
// DB place_order 와 같은 계산: 정액 / 정률(10원 내림, 최대 할인) / 무료배송(=배송비)
function couponDiscount(c, sub, ship) {
  if (!c) return 0;
  if (c.kind === 'amount') return Math.min(c.value, sub);
  if (c.kind === 'percent') return Math.min(c.max_discount || Infinity, Math.floor(sub * c.value / 100 / 10) * 10);
  if (c.kind === 'free_ship') return ship;
  return 0;
}
const couponLabel = c => c.kind === 'amount' ? `${won(c.value)}원 할인` : c.kind === 'percent' ? `${c.value}% 할인${c.max_discount ? `(최대 ${won(c.max_discount)}원)` : ''}` : '배송비 무료';

function couponBox(sub, ship) {
  const list = S.myCoupons || [], cur = S.coupon;
  // 이미 무료배송이면 무료배송 쿠폰은 쓸 수 없게 (0원 할인으로 쿠폰만 소진되지 않도록)
  const noShip = c => c.kind === 'free_ship' && !ship;
  const ok = c => (c.min_order || 0) <= sub && !noShip(c);
  return `
  <div class="cp-box">
    <div class="cp-h">쿠폰 ${list.length ? `<span class="mut small">사용 가능 ${list.length}장</span>` : ''}</div>
    ${cur ? `
      <div class="cp-on ${ok(cur) ? '' : 'bad'}">
        <div><b>${esc(cur.name)}</b><div class="small">${couponLabel(cur)}${cur.min_order ? ` · ${won(cur.min_order)}원 이상` : ''}</div>
          ${ok(cur) ? '' : `<div class="small" style="color:var(--bad)">${noShip(cur) ? '이미 무료배송이라 쓸 필요가 없어요' : `${won(cur.min_order - sub)}원 더 담아야 쓸 수 있어요`}</div>`}</div>
        <button class="rm" id="cpx">빼기</button>
      </div>
      ${ok(cur) ? `<div class="row disc-row"><span>쿠폰 할인</span><b>−${won(couponDiscount(cur, sub, ship))}원</b></div>` : ''}` : `
      ${list.length ? `<select id="cpsel"><option value="">쿠폰 선택</option>${list.map(c => `<option value="${c.id}" ${ok(c) ? '' : 'disabled'}>${esc(c.name)} · ${couponLabel(c)}${ok(c) ? '' : noShip(c) ? ' (이미 무료배송)' : ` (${won(c.min_order)}원 이상)`}</option>`).join('')}</select>` : ''}
      <div class="cp-code-row"><input id="cpcode" placeholder="쿠폰 코드 입력" autocomplete="off"><button class="btn sm" id="cpapply" type="button">적용</button></div>
      <div class="err" id="cperr"></div>`}
  </div>`;
}

function bindCoupon() {
  const sel = $('#cpsel'), x = $('#cpx'), ap = $('#cpapply');
  if (sel) sel.onchange = () => { const c = (S.myCoupons || []).find(c => c.id === +sel.value); if (c) { S.coupon = c; viewCart(); } };
  if (x) x.onclick = () => { S.coupon = null; viewCart(); };
  if (ap) ap.onclick = async () => {
    const code = $('#cpcode').value.trim();
    if (!code) return $('#cperr').textContent = '쿠폰 코드를 입력해 주세요.';
    ap.disabled = true;
    try { const c = await api.checkCoupon(code); S.coupon = { ...c, code: code.toUpperCase() }; toast('쿠폰을 적용했습니다'); viewCart(); }
    catch (e) { $('#cperr').textContent = errMsg(e); ap.disabled = false; }
  };
}

// ---------------------------------------------------------------- 장바구니 / 주문서
// 지금 가격·설정 기준 장바구니 총액 (주문 직전 변경 확인용 · viewCart 계산과 동일)
function cartTotal() {
  const { sub, kdisc } = cartCalc(getCart());
  const ship = shippingFor(sub), c = S.coupon;
  const cp = c && (c.min_order || 0) <= sub && !(c.kind === 'free_ship' && !ship) ? c : null;
  const t = sub + ship - (cp ? couponDiscount(cp, sub, ship) : 0);
  return t - Math.min(kdisc, t);
}

function viewCart() {
  const cart = getCart();
  if (!cart.length) {
    app().innerHTML = `<div class="page-head"><div><div class="eyebrow">Cart</div><h1>장바구니</h1></div></div>
      <div class="empty">장바구니가 비어 있습니다.<br><a class="btn" href="#/products">상품 보러 가기</a></div>`;
    return;
  }
  let blocked = false;
  const C = cartCalc(cart), { pq, sub, listSub } = C;
  const quote = [];
  const stockWarn = vs => { const v = vs.find(v => v && C.need[v.id] > v.stock); return !v ? '' : !v.stock ? `${esc(v.option_name)} 품절 · 삭제 후 주문해 주세요.` : `${esc(product(v.product_id)?.name || '')} ${esc(v.option_name)} 재고가 ${v.stock}개 남았습니다. 수량을 줄여 주세요.`; };
  const lines = cart.map((c, i) => {
    if (c.kit_id) {   // 패키지 줄
      const k = kit(c.kit_id), vs = (c.picks || []).map(variant);
      if (!k || !vs.length || vs.some(v => !v)) { blocked = true; return `<div class="line"><div></div><div><h4>판매 종료된 패키지</h4><div class="warn">삭제 후 주문해 주세요.</div></div><div class="r"><button class="rm" data-rm="${i}">삭제</button></div></div>`; }
      const warn = stockWarn(vs); if (warn) blocked = true;
      const us = vs.reduce((a, v) => a + C.unit(v), 0), kp = kitPrice(us, k);
      vs.forEach(v => { const r = rateFor(pq[v.product_id], S.settings); quote.push({ product_name: product(v.product_id).name, option_name: v.option_name, unit_price: C.unit(v), discount_rate: r, qty: c.qty, line_total: C.unit(v) * c.qty }); });
      return `
    <div class="line kit-line">
      <a href="#/kit/${k.id}"><img src="${thumb(k.image)}" alt=""></a>
      <div><h4><span class="kit-tag">패키지</span>${esc(k.name)}</h4>
        <div class="o">${vs.map(v => `${esc(product(v.product_id).name)} · <b>${esc(v.option_name)}</b>`).join('<br>')}</div>
        <div class="p"><s class="mut">${won(us * c.qty)}</s> ${won(kp * c.qty)}원</div>${warn ? `<div class="warn">${warn}</div>` : ''}</div>
      <div class="r">
        <div class="qty"><button data-q="${i}" data-d="-1">−</button><input value="${c.qty}" data-qi="${i}" inputmode="numeric"><button data-q="${i}" data-d="1">+</button></div>
        <button class="rm" data-rm="${i}">삭제</button>
      </div>
    </div>`;
    }
    const v = variant(c.variant_id), p = v && product(v.product_id);
    if (!v || !p) { blocked = true; return `<div class="line"><div></div><div><h4>판매 종료된 상품</h4><div class="warn">삭제 후 주문해 주세요.</div></div><div class="r"><button class="rm" data-rm="${i}">삭제</button></div></div>`; }
    let warn = '';
    if (!v.stock) { warn = '품절되었습니다. 삭제 후 주문해 주세요.'; blocked = true; }
    else if (C.need[v.id] > v.stock) { warn = `재고가 ${v.stock}개 남았습니다${C.need[v.id] > c.qty ? ' (패키지에 담긴 수량 포함)' : ''}. 수량을 줄여 주세요.`; blocked = true; }
    else if (c.qty < (v.min_qty || 1)) { warn = `최소 주문수량은 ${v.min_qty}개입니다.`; blocked = true; }
    const rate = rateFor(pq[p.id], S.settings), u = unitPrice(v.price, rate);
    quote.push({ product_name: p.name, option_name: v.option_name, unit_price: u, discount_rate: rate, qty: c.qty, line_total: u * c.qty });
    return `
    <div class="line">
      <a href="#/p/${p.id}"><img src="${thumb(v.image || p.image)}" alt=""></a>
      <div><h4>${esc(p.name)}</h4><div class="o">${esc(v.option_name)} · ${rate ? `<s>${won(v.price)}</s> ` : ''}${won(u)}원${rate ? ` <em class="disc">${rate}%</em>` : ''}</div>
        <div class="p">${won(u * c.qty)}원</div>${warn ? `<div class="warn">${warn}</div>` : ''}</div>
      <div class="r">
        <div class="qty"><button data-q="${i}" data-d="-1">−</button><input value="${c.qty}" data-qi="${i}" inputmode="numeric"><button data-q="${i}" data-d="1">+</button></div>
        <button class="rm" data-rm="${i}">삭제</button>
      </div>
    </div>`;
  }).join('');
  const ship = shippingFor(sub), d = S.dealer, st = S.settings;
  if (S.myCoupons === undefined) { S.myCoupons = null; api.myCoupons().then(l => { S.myCoupons = l; if (location.hash === '#/cart') viewCart(); }).catch(() => { S.myCoupons = []; }); }
  const need = st.free_shipping_over && ship ? st.free_shipping_over - sub : 0;
  const cp = S.coupon && (S.coupon.min_order || 0) <= sub && !(S.coupon.kind === 'free_ship' && !ship) ? S.coupon : null;
  // 주문 일시 중지 (관리자 설정) — 장바구니·견적서는 그대로, 관리자 계정은 테스트용으로 주문 가능
  const closed = st.orders_open === false && !d.is_admin;
  const cdisc = cp ? couponDiscount(cp, sub, ship) : 0;
  const kdisc = Math.min(C.kdisc, sub + ship - cdisc);
  const hasKit = cart.some(c => c.kit_id);
  if (S.points === undefined) { S.points = null; api.myPoints().then(x => { S.points = x; if (location.hash === '#/cart') viewCart(); }).catch(() => { S.points = { balance: 0, list: [] }; }); }
  // 입력하던 주문서 내용 유지 (수량을 바꿔 화면을 다시 그려도 지워지지 않게)
  const D = S.draft = S.draft || {
    orderer_name: d.manager_name, orderer_phone: d.phone,
    dest: 'store', ship_name: d.manager_name, ship_phone: d.phone, addr1: d.address || '', addr2: '',
    c_name: '', c_phone: '', c_addr1: '', c_addr2: '',
    depositor: d.manager_name || d.company, memo: '', tax: false, tax_biz_no: d.biz_no || '', tax_email: d.email, save_addr: false,
  };
  const store = D.dest === 'store';
  if (D.tax || !CARD_ON() || hasKit) D.pay = 'bank';   // 패키지는 무통장 주문만
  const card = D.pay === 'card';
  // 포인트: 보유 잔액과 결제 금액 안에서만 (카드 결제는 포인트 미사용)
  const ptBal = S.points?.balance || 0;
  const ptMax = Math.max(0, Math.min(ptBal, sub + ship - cdisc - kdisc));
  const pts = card ? 0 : Math.min(Math.max(0, D.points || 0), ptMax);
  const pay = sub + ship - cdisc - kdisc - pts;

  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Cart · Checkout</div><h1>장바구니 · 주문서</h1></div></div>
  <div class="cart">
    <div>
      <div class="lines">${lines}</div>
      <form id="of" class="panel co" style="margin-top:28px" novalidate>
        <h2>주문자 정보</h2>
        <div class="orderer-co">${esc(d.company)}${d.branch ? ' ' + esc(d.branch) : ''} <span class="mut">· ${esc(d.email)}</span></div>
        <div class="grid2">
          <div class="field"><label>주문 담당자<em>*</em></label><input name="orderer_name" value="${esc(D.orderer_name)}"></div>
          <div class="field"><label>연락처<em>*</em></label><input name="orderer_phone" value="${esc(D.orderer_phone)}" inputmode="tel"></div>
        </div>

        <h2 class="sec2">배송지 정보</h2>
        <div class="seg">
          <label class="${store ? 'on' : ''}"><input type="radio" name="dest" value="store" ${store ? 'checked' : ''}> 기본 배송지로 받기</label>
          <label class="${store ? '' : 'on'}"><input type="radio" name="dest" value="customer" ${store ? '' : 'checked'}> 다른 주소로 받기</label>
        </div>
        ${store ? `
        <div class="grid2">
          <div class="field"><label>받는 분<em>*</em></label><input name="ship_name" value="${esc(D.ship_name)}"></div>
          <div class="field"><label>연락처<em>*</em></label><input name="ship_phone" value="${esc(D.ship_phone)}" inputmode="tel"></div>
        </div>
        ${addrField('배송지', D.addr1, true)}
        <label class="check"><input type="checkbox" name="save_addr" ${D.save_addr ? 'checked' : ''}> <span>이 주소를 내 정보의 기본 배송지로 저장</span></label>` : `
        <p class="small mut" style="margin:0 0 12px">고객 댁이나 다른 지점 등 기본 배송지가 아닌 곳으로 보냅니다.</p>
        <div class="grid2">
          <div class="field"><label>받는 분<em>*</em></label><input name="ship_name" value="${esc(D.c_name)}"></div>
          <div class="field"><label>연락처<em>*</em></label><input name="ship_phone" value="${esc(D.c_phone)}" inputmode="tel"></div>
        </div>
        ${addrField('배송지', D.c_addr1, true)}`}

        <h2 class="sec2">결제 방법</h2>
        ${CARD_ON() ? `<div class="seg paysel">
          <label class="${card ? '' : 'on'}"><input type="radio" name="pay" value="bank" ${card ? '' : 'checked'}> <span><b>무통장 입금</b><small>세금계산서 발행 가능</small></span></label>
          <label class="${card ? 'on' : ''} ${D.tax ? 'dis' : ''}"><input type="radio" name="pay" value="card" ${card ? 'checked' : ''} ${D.tax ? 'disabled' : ''}> <span><b>카드 · 간편결제</b><small>${D.tax ? '세금계산서 요청 시 선택 불가' : '결제 즉시 입금확인'}</small></span></label>
        </div>` : ''}
        ${card ? '<p class="small mut" style="margin:-4px 0 14px">카드 결제는 카드 전표가 증빙이라 세금계산서를 따로 발행하지 않아요.</p>' : `
        <div class="field"><label>입금자명<em>*</em></label><input name="depositor" value="${esc(D.depositor)}"><span class="hint">입금 확인에 사용됩니다. 실제 입금하실 이름과 같게 적어 주세요.${cutoffText(S.settings.same_day_cutoff) ? `<br>${cutoffText(S.settings.same_day_cutoff)}까지 입금 확인되면 당일 출고돼요.` : ''}</span></div>
        <label class="check"><input type="checkbox" name="tax" ${D.tax ? 'checked' : ''}> <span><b>세금계산서 발행 요청</b></span></label>
        ${D.tax ? `
        <div class="grid2 taxbox">
          <div class="field"><label>사업자등록번호<em>*</em></label><input name="tax_biz_no" value="${esc(D.tax_biz_no)}" inputmode="numeric" placeholder="000-00-00000"></div>
          <div class="field"><label>계산서 받을 이메일<em>*</em></label><input name="tax_email" value="${esc(D.tax_email)}" type="email"></div>
        </div>` : ''}`}
        <div class="field" style="margin-top:6px"><label>요청사항</label><textarea name="memo" rows="2" placeholder="예) 출고 전 연락 부탁드립니다">${esc(D.memo)}</textarea></div>
      </form>
    </div>
    <div class="sum panel">
      <h2>결제 금액</h2>
      <div class="row"><span>상품 금액</span><b>${won(listSub)}원</b></div>
      ${listSub > sub ? `<div class="row disc-row"><span>수량 할인</span><b>−${won(listSub - sub)}원</b></div>` : ''}
      ${kdisc ? `<div class="row disc-row"><span>패키지 할인</span><b>−${won(kdisc)}원</b></div>` : ''}
      <div class="row"><span>배송비</span><b>${ship ? won(ship) + '원' : '무료'}</b></div>
      ${need > 0 ? `<div class="free">${won(need)}원 더 담으면 무료배송</div>` : ''}
      ${couponBox(sub, ship)}
      ${ptBal > 0 && !card ? `<div class="pt-box">
        <div class="cp-h">포인트 <span class="mut small">보유 ${won(ptBal)}P</span></div>
        <div class="cp-code-row"><input id="ptin" inputmode="numeric" value="${pts || ''}" placeholder="사용할 포인트"><button class="btn sm" id="ptall" type="button">전액 사용</button></div>
        ${pts ? `<div class="row disc-row"><span>포인트 사용</span><b>−${won(pts)}원</b></div>` : ''}
      </div>` : ''}
      <div class="row tot"><span>${card ? '총 결제금액' : '총 입금액'}</span><b>${won(pay)}원</b></div>
      ${card ? '<p class="small mut" style="margin:14px 0">결제 방법 · <b style="color:var(--ink)">카드 · 간편결제</b><br>다음 화면에서 결제창이 열려요. 결제가 끝나면 바로 입금확인 처리됩니다.</p>'
        : `<p class="small mut" style="margin:14px 0">결제 방법 · <b style="color:var(--ink)">무통장 입금</b><br>주문 후 ${st.pay_deadline_days || 3}일 이내 입금해 주세요. 기한이 지나면 자동 취소됩니다.</p>`}
      ${closed ? `<div class="closed-note"><b>지금은 주문을 받지 않아요</b><div>${esc(st.orders_closed_msg || '입고 준비 중입니다. 주문이 열리면 공지로 알려드릴게요.')}</div></div>` : ''}
      <button class="btn pri block" id="order" ${blocked || closed ? 'disabled' : ''}>${closed ? '주문 준비 중' : `${won(pay)}원 ${card ? '카드 결제하기' : '주문하기'}`}</button>
      <div class="err" id="ordererr">${blocked ? '재고·수량을 확인해 주세요.' : ''}</div>
      <button class="btn ghost block" id="quote" style="margin-top:10px">견적서 받기 (인쇄 · PDF)</button>
      ${tierText(st) ? `<p class="small mut" style="margin-top:12px">수량 할인: ${tierText(st)} (같은 상품 옵션 합산)</p>` : ''}
    </div>
  </div>`;
  $('#quote').onclick = () => printDoc({
    kind: '견 적 서', no: '', date: `견적일 ${fmtDT(new Date()).slice(0, 10)} · 유효기간 7일`,
    to: { company: `${d.company}${d.branch ? ' ' + d.branch : ''}`, manager: d.manager_name, phone: d.phone, biz_no: d.biz_no },
    items: quote, shipping: ship, total: pay, biz: S.info, coupon: cp ? { name: cp.name, discount: cdisc } : null, points: pts, kit: kdisc,
    note: `· 표시 금액은 부가세 포함 금액입니다.\n· 결제: 무통장 입금 (주문 후 ${st.pay_deadline_days || 3}일 이내)\n· 재고 상황에 따라 수량이 변동될 수 있습니다.`,
  });

  bindCoupon();
  const ptin = $('#ptin');
  if (ptin) {
    const setPts = v => { D.points = Math.min(Math.max(0, Math.floor(v / 10) * 10), ptMax); viewCart(); };   // 10원 단위
    ptin.onchange = () => setPts(parseInt(ptin.value.replace(/\D/g, '')) || 0);
    $('#ptall').onclick = () => setPts(ptMax);
  }
  const f = $('#of');
  if (!store && D.c_addr2) f.addr2.value = D.c_addr2;
  if (store && D.addr2) f.addr2.value = D.addr2;
  f.orderer_name.addEventListener('input', () => {
    if (f.depositor && f.depositor.value === D.orderer_name) f.depositor.value = f.orderer_name.value;
  });
  $$('input[name=pay]', f).forEach(r => r.onchange = () => { keep(); D.pay = r.value; viewCart(); });
  const keep = () => {
    D.orderer_name = f.orderer_name.value; D.orderer_phone = f.orderer_phone.value;
    if (store) { D.ship_name = f.ship_name.value; D.ship_phone = f.ship_phone.value; D.addr1 = f.addr1.value; D.addr2 = f.addr2.value; D.save_addr = f.save_addr.checked; }
    else { D.c_name = f.ship_name.value; D.c_phone = f.ship_phone.value; D.c_addr1 = f.addr1.value; D.c_addr2 = f.addr2.value; }
    if (f.depositor) D.depositor = f.depositor.value;
    D.memo = f.memo.value; if (f.tax) D.tax = f.tax.checked;
    if (f.tax_biz_no) { D.tax_biz_no = f.tax_biz_no.value; D.tax_email = f.tax_email.value; }
  };
  f.addEventListener('input', keep);
  f.addEventListener('change', keep);
  ['orderer_phone', 'ship_phone'].forEach(k => f[k].addEventListener('input', () => { f[k].value = fmtPhone(f[k].value); keep(); }));
  if (f.tax_biz_no) f.tax_biz_no.addEventListener('input', () => { f.tax_biz_no.value = fmtBiz(f.tax_biz_no.value); keep(); });
  bindAddr(f);
  $$('input[name=dest]', f).forEach(r => r.onchange = () => { keep(); D.dest = r.value; viewCart(); });
  if (f.tax) f.tax.onchange = () => { keep(); viewCart(); };

  const setQty = (i, q) => { keep(); const c = getCart(); c[i].qty = Math.max(1, q); setCart(c); viewCart(); };
  $$('[data-q]').forEach(b => b.onclick = () => setQty(+b.dataset.q, getCart()[+b.dataset.q].qty + +b.dataset.d));
  $$('[data-qi]').forEach(inp => inp.onchange = () => setQty(+inp.dataset.qi, parseInt(inp.value) || 1));
  $$('[data-rm]').forEach(b => b.onclick = () => { keep(); const c = getCart(); c.splice(+b.dataset.rm, 1); setCart(c); viewCart(); });

  $('#order').onclick = async () => {
    keep();
    const err = $('#ordererr'), btn = $('#order');
    const addr = addrValue(f), t = x => (x || '').trim();
    const need = [t(D.orderer_name), t(D.orderer_phone), t(f.ship_name.value), t(f.ship_phone.value), addr, card ? 'card' : t(D.depositor)];
    if (need.some(x => !x)) { err.textContent = '필수 항목(*)을 모두 입력해 주세요.'; return; }
    if (!card && D.tax && (!t(D.tax_biz_no) || !t(D.tax_email))) { err.textContent = '세금계산서용 사업자등록번호와 이메일을 입력해 주세요.'; return; }
    const dest = store ? '기본 배송지' : '다른 주소';
    if (S.coupon && !cp && S.coupon.kind === 'free_ship' && !ship) { err.textContent = `이미 무료배송이라 쿠폰 '${S.coupon.name}'은 쓸 수 없어요. 쿠폰을 빼 주세요.`; return; }
    if (S.coupon && !cp) { err.textContent = `쿠폰 '${S.coupon.name}'은 ${won(S.coupon.min_order)}원 이상 주문 시 쓸 수 있어요. 쿠폰을 빼거나 상품을 더 담아 주세요.`; return; }
    // 화면을 연 뒤 관리자가 가격·할인·배송비를 바꿨을 수 있어 최신 값으로 다시 계산
    btn.disabled = true;
    await refreshStock();
    try { S.settings = (await api.catalog()).settings || S.settings; } catch (e) { /* 그대로 진행 */ }
    btn.disabled = false;
    if (cartTotal() !== sub + ship - cdisc - kdisc) { viewCart(); toast('가격·배송비가 변경되어 다시 계산했어요. 금액을 확인하고 다시 주문해 주세요.', 4000); return; }
    if (!await ask(card ? `총 ${won(pay)}원을 카드로 결제할까요?\n배송: ${dest} (${t(f.ship_name.value)})\n결제창에서 30분 안에 결제하지 않으면 주문이 자동 취소돼요.` : `총 ${won(pay)}원을 주문하시겠습니까?${pts ? `\n(포인트 ${won(pts)}P 사용)` : ''}\n배송: ${dest} (${t(f.ship_name.value)})`, { ok: card ? '결제하기' : '주문하기' })) return;
    btn.disabled = true; btn.textContent = '주문 처리 중…'; err.textContent = '';
    try {
      const common = {
        p_items: getCart().filter(c => !c.kit_id).map(c => ({ variant_id: c.variant_id, qty: c.qty })),
        p_ship_name: t(f.ship_name.value), p_ship_phone: t(f.ship_phone.value),
        p_ship_address: addr, p_memo: [store ? '' : '[다른 주소 배송]', t(D.memo)].filter(Boolean).join(' ') || null,
        p_orderer_name: t(D.orderer_name), p_orderer_phone: t(D.orderer_phone),
        ...(cp ? (cp.code ? { p_coupon_code: cp.code } : { p_coupon_id: cp.id }) : {}),
        ...(DEMO && cp ? { _coupon: cp } : {}),
      };
      const bankArgs = { ...common, p_depositor: t(D.depositor),
        p_tax_invoice: !!D.tax, p_tax_biz_no: D.tax ? t(D.tax_biz_no) : null, p_tax_email: D.tax ? t(D.tax_email) : null };
      const p_kits = getCart().filter(c => c.kit_id).map(c => ({ kit_id: c.kit_id, picks: c.picks, qty: c.qty }));
      const r = card ? await api.placeOrderCard(common) : await api.placeOrderPoints({ ...bankArgs, p_points: pts, ...(p_kits.length ? { p_kits } : {}) });
      // 기본 배송지 저장 / 비어 있던 사업자번호 채우기
      const patch = {};
      if (store && D.save_addr && addr !== S.dealer.address) patch.address = addr;
      if (D.tax && !S.dealer.biz_no) patch.biz_no = t(D.tax_biz_no);
      if (Object.keys(patch).length) { try { await api.updateMe(patch); Object.assign(S.dealer, patch); } catch (e) {} }
      setCart([]);
      S.orders = null; S.draft = null; S.coupon = null; S.myCoupons = undefined; S.points = undefined;
      await refreshStock();
      if (card) {   // 주문 생성 → 결제창 (실패·닫기 시 주문내역에서 다시 결제 가능)
        btn.textContent = '결제창 여는 중…';
        const o = (await loadOrders(true)).find(x => x.order_no === r.order_no) || { ...r, order_items: [] };
        try { await payWithCard(o); } catch (e2) { location.hash = '#/orders'; setTimeout(() => toast(errMsg(e2) + ' · 주문내역에서 다시 결제할 수 있어요', 5000), 300); }
        return;
      }
      location.hash = '#/done/' + r.order_no;
    } catch (e) {
      err.textContent = errMsg(e);
      btn.disabled = false; btn.textContent = '다시 주문하기';
      await refreshStock();
    }
  };
}

// ---------------------------------------------------------------- 내 정보
function viewMe() {
  const d = S.dealer;
  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">My Account</div><h1>내 정보</h1></div></div>
  <div class="me-grid">
    <form id="mf" class="panel" novalidate>
      <h2>딜러 정보</h2>
      <div class="locked-box">
        <div class="lk-h">승인된 사업자 정보 <span>변경이 필요하면 <a href="#/inquiries/new">1:1 문의</a>로 요청해 주세요</span></div>
        <dl>
          ${d.brands?.length ? `<dt>취급 브랜드</dt><dd>${esc(d.brands.join(', '))}</dd>` : ''}
          <dt>딜러사명</dt><dd>${esc(d.company)}</dd>
          <dt>지점명</dt><dd>${esc(d.branch || '-')}</dd>
          ${d.biz_no ? `<dt>사업자등록번호</dt><dd>${esc(d.biz_no)}</dd>` : ''}
          <dt>이메일 (아이디)</dt><dd>${esc(d.email)}</dd>
        </dl>
      </div>
      <h3 class="ed-h">변경 가능한 정보</h3>
      <div class="grid2">
        <div class="field"><label>담당자 성함<em>*</em></label><input name="manager_name" value="${esc(d.manager_name)}"></div>
        <div class="field"><label>직급/직책</label><input name="position" value="${esc(d.position)}" placeholder="예) 매니저, 대리, 지점장"></div>
        <div class="field"><label>휴대폰<em>*</em></label><input name="phone" value="${esc(d.phone)}" inputmode="tel"></div>
      </div>
      ${d.biz_no ? '' : `<div class="field"><label>사업자등록번호</label><input name="biz_no" value="" inputmode="numeric" placeholder="000-00-00000"><span class="hint">한 번 입력하면 이후에는 1:1 문의로만 바꿀 수 있어요. 세금계산서 요청 시 자동으로 채워집니다.</span></div>`}
      ${addrField('기본 배송지', d.address || '')}
      <button class="btn pri" type="submit">저장</button><div class="err" id="merr"></div>
    </form>
    <div class="me-side">
    <div class="panel my-cp" id="mypt" hidden></div>
    <div class="panel my-cp" id="mycp"><h2>내 쿠폰</h2><div class="mut small">불러오는 중…</div></div>
    <form id="pf" class="panel" novalidate>
      <h2>비밀번호 변경</h2>
      <div class="field"><label>새 비밀번호</label><input name="pw" type="password" autocomplete="new-password" placeholder="6자 이상"></div>
      <div class="field"><label>새 비밀번호 확인</label><input name="pw2" type="password" autocomplete="new-password"></div>
      <button class="btn" type="submit">비밀번호 변경</button><div class="err" id="perr"></div>
      <hr style="border:0;border-top:1px solid var(--hair);margin:22px 0 16px">
      ${d.is_admin ? `<a class="btn pri block" href="admin.html" style="margin-bottom:8px">관리자 페이지로 이동</a>` : ''}
      <button class="btn ghost block" type="button" data-act="logout">로그아웃</button>
    </form>
    </div>
  </div>`;
  api.myCoupons().then(list => {
    S.myCoupons = list;
    const el = $('#mycp'); if (!el) return;
    el.innerHTML = `<h2>내 쿠폰 <span class="mut small" style="font-weight:400">${list.length}장</span></h2>` + (list.length
      ? list.map(c => `<div class="cp-item"><b>${esc(c.name)}</b><div class="small">${couponLabel(c)}${c.min_order ? ` · ${won(c.min_order)}원 이상` : ''}${c.first_order_only ? ' · 첫 주문' : ''}</div>${c.ends_at ? `<div class="small mut">${fmtDT(c.ends_at).slice(0, 10)}까지</div>` : ''}</div>`).join('') + '<p class="small mut" style="margin:10px 0 0">주문서의 쿠폰 칸에서 골라 쓰세요.</p>'
      : '<div class="mut small">사용 가능한 쿠폰이 없습니다. 쿠폰 코드가 있다면 주문서에서 입력하세요.</div>');
  }).catch(() => { const el = $('#mycp'); if (el) el.remove(); });
  api.myPoints().then(x => {
    S.points = x;
    const el = $('#mypt'); if (!el || (!x.balance && !x.list.length)) return;
    el.hidden = false;
    el.innerHTML = `<h2>내 포인트 <b class="pt-bal">${won(x.balance)}P</b></h2><div class="small mut" style="margin-bottom:8px">주문서에서 1P = 1원으로 사용할 수 있어요.</div>` +
      x.list.slice(0, 10).map(l => `<div class="pt-row"><div><b>${esc(l.reason || { grant: '지급', deduct: '차감', use: '주문 사용', refund: '취소 환불' }[l.kind] || '')}</b><div class="small mut">${fmtDT(l.created_at)}</div></div><b class="${l.amount > 0 ? 'plus' : ''}">${l.amount > 0 ? '+' : '−'}${won(Math.abs(l.amount))}P</b></div>`).join('');
  }).catch(() => {});
  const f = $('#mf');
  f.phone.oninput = () => f.phone.value = fmtPhone(f.phone.value);
  if (f.biz_no) f.biz_no.oninput = () => f.biz_no.value = fmtBiz(f.biz_no.value);
  bindAddr(f);
  f.onsubmit = async e => {
    e.preventDefault();
    const v = k => f[k].value.trim();
    if (!v('manager_name') || !v('phone')) return $('#merr').textContent = '필수 항목(*)을 입력해 주세요.';
    const patch = { manager_name: v('manager_name'), position: v('position') || null, phone: v('phone'), address: addrValue(f) || null };
    if (f.biz_no && v('biz_no')) patch.biz_no = v('biz_no');
    try { await api.updateMe(patch); Object.assign(S.dealer, patch); S.draft = null; renderNav(); toast('내 정보를 저장했습니다'); viewMe(); }
    catch (err) { $('#merr').textContent = errMsg(err); }
  };
  $('#pf').onsubmit = async e => {
    e.preventDefault();
    const p = e.target;
    if (p.pw.value.length < 6) return $('#perr').textContent = '비밀번호는 6자 이상이어야 합니다.';
    if (p.pw.value !== p.pw2.value) return $('#perr').textContent = '비밀번호 확인이 일치하지 않습니다.';
    try { await api.updatePassword(p.pw.value); p.reset(); $('#perr').textContent = ''; toast('비밀번호를 변경했습니다'); }
    catch (err) { $('#perr').textContent = errMsg(err); }
  };
}

async function refreshStock() {
  try {
    const fresh = await api.stock();
    for (const f of fresh) { const v = variant(f.id); if (v) Object.assign(v, f); }
  } catch (e) { /* 다음 로딩 때 갱신 */ }
}

// ---------------------------------------------------------------- 카드 결제 (토스페이먼츠)
const CARD_ON = () => !!(window.TOSS_CLIENT_KEY || DEMO);
function loadToss() {
  if (window.TossPayments) return Promise.resolve();
  return new Promise((ok, bad) => { const sc = document.createElement('script'); sc.src = 'https://js.tosspayments.com/v2/standard'; sc.onload = ok; sc.onerror = () => bad(new Error('결제창을 불러오지 못했습니다')); document.head.appendChild(sc); });
}
// 결제창 → 끝나면 토스가 ?pay=success&o=주문번호&paymentKey=…&orderId=…&amount=… 로 돌려보냄 (boot 에서 승인)
async function payWithCard(o) {
  const base = location.origin + location.pathname;
  const tossOrderId = `${o.order_no}-${Math.random().toString(36).slice(2, 6)}`;   // 다시 결제할 때도 겹치지 않게
  if (DEMO) { location.href = `${base}${location.search ? location.search + '&' : '?'}pay=success&o=${o.order_no}&paymentKey=demo_${Date.now()}&orderId=${tossOrderId}&amount=${o.total}`; return; }
  await loadToss();
  const tp = TossPayments(window.TOSS_CLIENT_KEY);
  const payment = tp.payment({ customerKey: TossPayments.ANONYMOUS });
  const name = (o.order_items || o.items || [])[0]?.product_name || '브링고 주문';
  const cnt = (o.order_items || o.items || []).length;
  await payment.requestPayment({
    method: 'CARD',
    amount: { currency: 'KRW', value: o.total },
    orderId: tossOrderId,
    orderName: cnt > 1 ? `${name} 외 ${cnt - 1}건` : name,
    customerEmail: S.dealer.email, customerName: o.orderer_name || S.dealer.manager_name,
    successUrl: `${base}?pay=success&o=${encodeURIComponent(o.order_no)}`,
    failUrl: `${base}?pay=fail&o=${encodeURIComponent(o.order_no)}`,
  });
}
// 결제창에서 돌아왔을 때 처리 (boot 에서 호출) → 처리했으면 true
async function handlePayReturn() {
  const q = new URLSearchParams(location.search), pay = q.get('pay'), no = q.get('o');
  if (!pay || !no) return false;
  const keep = DEMO ? `?demo=${q.get('demo')}` : '';
  const go = h => { history.replaceState(null, '', location.pathname + keep + h); };
  if (pay === 'success') {
    app().innerHTML = '<div class="loading">결제를 확인하는 중…</div>';
    try {
      await api.confirmCard({ paymentKey: q.get('paymentKey'), orderId: q.get('orderId'), amount: +q.get('amount'), orderNo: no });
      S.orders = null;   // 장바구니는 주문을 만들 때 이미 비움 (다시 결제할 때 새 장바구니를 지우지 않도록)
      go('#/done/' + no);
    } catch (e) { S.orders = null; go('#/orders'); setTimeout(() => toast(errMsg(e), 6000), 300); }
  } else {
    const msg = q.get('message') || '결제가 취소되었습니다';
    S.orders = null; go('#/orders');
    setTimeout(() => toast(`${msg} · 주문내역에서 다시 결제하거나 취소할 수 있어요`, 6000), 300);
  }
  return true;
}
const cardPending = o => o.pay_method === 'card' && o.status === 'pending_payment';
function cardBox(o) {
  return `<div class="bank cardbox"><dl>
    <dt>결제 금액</dt><dd class="amt">${won(o.total)}원</dd>
    <dt>결제 기한</dt><dd>${fmtDT(o.pay_deadline)}까지 <span class="mut small">· 지나면 자동 취소돼요</span></dd>
  </dl><button class="btn pri block" data-paycard="${o.id}" style="margin-top:14px">${won(o.total)}원 카드 결제하기</button></div>`;
}
const payLine = o => o.pay_method === 'card'
  ? (o.payment_key ? `카드 결제${o.pay_info?.approvedAt ? ` · ${fmtDT(o.pay_info.approvedAt).slice(5)}` : ''}${o.pay_info?.receiptUrl ? ` <a class="track-btn" href="${esc(o.pay_info.receiptUrl)}" target="_blank" rel="noopener">영수증 ↗</a>` : ''}${o.pay_info?.cancelledAt ? ' · <b style="color:var(--bad)">결제 취소(환불)</b>' : ''}` : '카드 결제 대기')
  : '무통장 입금';

// ---------------------------------------------------------------- 주문 완료
function bankBox(o) {
  const st = S.settings;
  return `
  <div class="bank"><dl>
    <dt>입금 금액</dt><dd class="amt">${won(o.total)}원</dd>
    <dt>입금 계좌</dt><dd>${esc(st.bank_name)} ${esc(st.bank_account)}<button class="copy" data-copy="${esc(st.bank_account)}">복사</button></dd>
    <dt>예금주</dt><dd>${esc(st.bank_holder)}</dd>
    <dt>입금자명</dt><dd>${esc(o.depositor_name)}</dd>
    <dt>입금 기한</dt><dd>${fmtDT(o.pay_deadline)}까지</dd>
  </dl>${cutoffText(st.same_day_cutoff) ? `<p class="cutoff"><b>${cutoffText(st.same_day_cutoff)}</b>까지 입금 확인되면 <b>당일 출고</b>돼요 <span class="mut">(주말·공휴일 제외)</span></p>` : ''}</div>`;
}

const itemsTable = o => `<table class="itbl">${(o.order_items || []).map(it => `<tr><td>${esc(it.product_name)} <span class="mut">· ${esc(it.option_name)}</span></td><td class="n">${it.discount_rate ? `<em class="disc">${it.discount_rate}%</em> ` : ''}${won(it.unit_price)} × ${it.qty}</td><td class="n">${won(it.line_total)}원</td></tr>`).join('')}
  <tr><td class="mut">배송비</td><td></td><td class="n">${o.shipping_fee ? won(o.shipping_fee) + '원' : '무료'}</td></tr>
  ${o.kit_discount ? `<tr><td class="mut">패키지 할인 · ${esc((o.kits || []).map(k => `${k.name} ×${k.qty}`).join(', '))}</td><td></td><td class="n" style="color:var(--acc)">−${won(o.kit_discount)}원</td></tr>` : ''}
  ${o.coupon_discount ? `<tr><td class="mut">쿠폰 · ${esc(o.coupon_name || '')}</td><td></td><td class="n" style="color:var(--acc)">−${won(o.coupon_discount)}원</td></tr>` : ''}
  ${o.points_used ? `<tr><td class="mut">포인트 사용</td><td></td><td class="n" style="color:var(--acc)">−${won(o.points_used)}원</td></tr>` : ''}
  <tr class="tt"><td>합계</td><td></td><td class="n">${won(o.total)}원</td></tr></table>`;

function printStatement(o, kind = '거 래 명 세 서') {
  const d = S.dealer;
  printDoc({
    kind, no: o.order_no, date: `주문일 ${fmtDT(o.created_at).slice(0, 10)}`,
    to: { company: `${d.company}${d.branch ? ' ' + d.branch : ''}`, manager: o.orderer_name || d.manager_name, phone: o.orderer_phone || d.phone, biz_no: o.tax_biz_no || d.biz_no },
    items: o.order_items || [], shipping: o.shipping_fee, total: o.total, biz: S.info,
    coupon: o.coupon_discount ? { name: o.coupon_name, discount: o.coupon_discount } : null, points: o.points_used || 0, kit: o.kit_discount || 0,
    note: `· 표시 금액은 부가세 포함 금액입니다.\n· 받는 분: ${o.ship_name} (${o.ship_phone}) ${o.ship_address}`,
  });
}

async function viewDone(no) {
  const orders = await loadOrders();
  const o = orders.find(x => x.order_no === no);
  if (!o) return viewOrders();
  app().innerHTML = `
  <div class="done">
    <div class="eyebrow">Order Complete</div>
    <h1>${o.pay_method === 'card' && o.payment_key ? '결제가 완료되었습니다' : '주문이 접수되었습니다'}</h1>
    ${o.points_used && !o.total
      ? `<p class="mut">주문번호 <b class="num" style="color:var(--ink)">${esc(o.order_no)}</b> · 포인트로 전액 결제되어 입금 없이 출고 준비를 시작합니다.</p>`
      : o.pay_method === 'card' && o.payment_key
      ? `<p class="mut">주문번호 <b class="num" style="color:var(--ink)">${esc(o.order_no)}</b> · 결제가 확인되어 출고 준비를 시작합니다.</p>
         <div class="bank"><dl><dt>결제 금액</dt><dd class="amt">${won(o.total)}원</dd><dt>결제 수단</dt><dd>${payLine(o)}</dd></dl></div>`
      : cardPending(o) ? `<p class="mut">주문번호 <b class="num" style="color:var(--ink)">${esc(o.order_no)}</b> · 아직 결제가 끝나지 않았어요.</p>${cardBox(o)}`
      : `<p class="mut">주문번호 <b class="num" style="color:var(--ink)">${esc(o.order_no)}</b> · 아래 계좌로 입금해 주시면 확인 후 출고합니다.</p>${bankBox(o)}`}
    <h2 style="margin-top:26px">주문 상품</h2>
    ${itemsTable(o)}
    <p class="small mut" style="margin-top:14px">받는 분 ${esc(o.ship_name)} · ${esc(o.ship_phone)} · ${esc(o.ship_address)}</p>
    ${o.pay_method === 'card' || o.status !== 'pending_payment' ? '' : `<p class="small mut">${esc(S.settings.notice || '')}</p>`}
    <div class="done-acts"><a class="btn pri" href="#/orders">주문내역 보기</a><button class="btn" id="stmt">주문서 출력</button><a class="btn ghost" href="#/products">계속 둘러보기</a></div>
  </div>`;
  $('#stmt').onclick = () => printStatement(o, '주 문 서');
  bindPayCard();
}
function bindPayCard() {
  $$('[data-paycard]').forEach(b => b.onclick = async () => {
    const o = (S.orders || []).find(x => x.id === +b.dataset.paycard);
    b.disabled = true;
    try { await payWithCard(o); } catch (e) { toast(errMsg(e)); }
    b.disabled = false;
  });
}

// ---------------------------------------------------------------- 주문 내역
async function loadOrders(force) {
  if (!S.orders || force) { S.orders = await api.orders(); renderNav(); }
  return S.orders;
}

async function viewOrders() {
  app().innerHTML = `<div class="loading">주문내역을 불러오는 중…</div>`;
  const orders = await loadOrders(true);
  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Orders · ${orders.length}</div><h1>주문내역</h1></div></div>
  ${!orders.length ? `<div class="empty">아직 주문 내역이 없습니다.<br><a class="btn" href="#/products">상품 보러 가기</a></div>` : `
  <div class="orders">
    ${orders.map((o, i) => {
      const step = FLOW.indexOf(o.status);
      const items = o.order_items || [];
      const title = items[0] ? esc(items[0].product_name) + (items.length > 1 ? ` 외 ${items.length - 1}건` : '') : '';
      return `
      <details class="ord" ${i === 0 && o.status === 'pending_payment' ? 'open' : ''}>
        <summary>
          <div><div class="no">${esc(o.order_no)}</div><div class="dt">${fmtDT(o.created_at)}</div></div>
          <div class="small">${title}</div>
          <div class="amt">${won(o.total)}원</div>
          <div>${cardPending(o) ? '<span class="badge st-pending_payment">결제대기</span>' : statusBadge(o.status)}</div>
        </summary>
        <div class="body">
          ${o.status !== 'cancelled' ? `<div class="steps">${FLOW.map((s, k) => `<i class="${k <= step ? 'on' : ''}">${STATUS[s]}</i>`).join('')}</div>` : `<p class="small mut">취소됨 · ${fmtDT(o.cancelled_at)}${o.cancel_reason ? ' · ' + esc(o.cancel_reason) : ''}</p>`}
          ${itemsTable(o)}
          <div class="meta">
            <div><span>결제</span>${payLine(o)}</div>
            ${o.orderer_name ? `<div><span>주문자</span>${esc(o.orderer_name)} · ${esc(o.orderer_phone || '')}</div>` : ''}
            <div><span>받는 분</span>${esc(o.ship_name)} · ${esc(o.ship_phone)}</div>
            ${o.tax_invoice ? `<div><span>세금계산서</span>${o.tax_issued ? '발행 완료' : '발행 요청'} · ${esc(o.tax_biz_no || '')}</div>` : ''}
            <div><span>배송지</span>${esc(o.ship_address)}</div>
            ${o.memo ? `<div><span>요청사항</span>${esc(o.memo)}</div>` : ''}
            ${o.tracking_no ? `<div><span>송장</span>${esc(o.carrier || '')} ${esc(o.tracking_no)}<button class="copy" data-copy="${esc(o.tracking_no)}">복사</button>${trackUrl(o.carrier, o.tracking_no) ? ` <a class="track-btn" href="${esc(trackUrl(o.carrier, o.tracking_no))}" target="_blank" rel="noopener">배송 조회 ↗</a>` : ''}</div>` : ''}
            ${o.status === 'shipped' ? `<div><span>수령 확인</span>배송 시작 ${S.settings.auto_deliver_days || 3}일 후 자동 완료</div>` : ''}
            ${o.status === 'delivered' && o.delivered_at ? `<div><span>배송완료</span>${fmtDT(o.delivered_at)}${o.delivered_by === 'dealer' ? ' · 수령 확인' : o.delivered_by === 'auto' ? ' · 자동 처리' : ''}</div>` : ''}
          </div>
          ${cardPending(o) ? cardBox(o) : o.status === 'pending_payment' ? bankBox(o) : ''}
          <div class="acts">
            ${o.status === 'pending_payment' && !cardPending(o) ? (o.paid_notified_at
              ? `<span class="badge st-paid">입금 알림 보냄 · ${fmtDT(o.paid_notified_at).slice(5)}</span>`
              : `<button class="btn pri sm" data-paid="${o.id}">입금했어요</button>`) : ''}
            ${o.status === 'shipped' ? `<button class="btn pri sm" data-recv="${o.id}">받았어요</button>` : ''}
            ${o.status !== 'cancelled' ? `<button class="btn ghost sm" data-stmt="${o.id}">거래명세서</button>` : ''}
            <button class="btn ghost sm" data-reorder="${o.id}">다시 담기</button>
            ${['shipped', 'delivered'].includes(o.status) ? `<a class="btn ghost sm" href="#/inquiries/new?order=${o.id}&cat=${encodeURIComponent('교환·반품')}">교환·반품 문의</a>` : `<a class="btn ghost sm" href="#/inquiries/new?order=${o.id}">1:1 문의</a>`}
            ${o.status === 'pending_payment' ? `<button class="btn ghost sm" data-cancel="${o.id}">주문 취소</button>` : ''}
            ${window.KAKAO_CHANNEL_URL ? `<a class="btn ghost sm kakao-btn" href="${esc(window.KAKAO_CHANNEL_URL)}" target="_blank" rel="noopener" data-copy="주문번호 ${esc(o.order_no)}">이 주문 카카오톡 문의</a>` : ''}
          </div>
        </div>
      </details>`;
    }).join('')}
  </div>`}`;
  $$('[data-cancel]').forEach(b => b.onclick = async () => {
    const o = orders.find(x => x.id === +b.dataset.cancel) || {};
    if (!await ask(`이 주문을 취소하시겠습니까?\n담긴 상품의 재고가 복원됩니다.${o.points_used ? `\n사용한 포인트 ${won(o.points_used)}P는 다시 적립됩니다.` : ''}`, { ok: '주문 취소', cancel: '닫기', danger: true })) return;
    b.disabled = true;
    try { await api.cancel(+b.dataset.cancel); toast('주문을 취소했습니다'); await refreshStock(); viewOrders(); }
    catch (e) { toast(errMsg(e)); b.disabled = false; }
  });
  bindPayCard();
  $$('[data-paid]').forEach(b => b.onclick = async () => {
    if (!await ask('입금하셨나요?\n관리자에게 입금 확인 요청 알림을 보냅니다.', { ok: '알림 보내기' })) return;
    b.disabled = true;
    try { await api.notifyPaid(+b.dataset.paid); toast('입금 확인 요청을 보냈습니다'); viewOrders(); }
    catch (e) { toast(errMsg(e)); b.disabled = false; }
  });
  $$('[data-recv]').forEach(b => b.onclick = async () => {
    if (!await ask('상품을 받으셨나요?\n배송완료로 변경됩니다.', { ok: '받았어요' })) return;
    b.disabled = true;
    try { await api.confirmReceived(+b.dataset.recv); toast('배송완료로 변경했습니다'); viewOrders(); }
    catch (e) { toast(errMsg(e)); b.disabled = false; }
  });
  $$('[data-stmt]').forEach(b => b.onclick = () => printStatement(orders.find(o => o.id === +b.dataset.stmt)));
  $$('[data-reorder]').forEach(b => b.onclick = () => reorder(+b.dataset.reorder));
}

// ---------------------------------------------------------------- 1:1 문의
const INQ_CATS = ['교환·반품', '불량', '배송', '대량 견적', '세금계산서', '기타'];
const INQ_ST = { open: ['답변 대기', 'st-pending_payment'], answered: ['답변 완료', 'st-paid'], closed: ['종료', 'st-cancelled'] };

async function loadInquiries(force) {
  if (!S.inquiries || force) S.inquiries = await api.inquiries();
  return S.inquiries;
}

async function viewInquiries() {
  app().innerHTML = `<div class="loading">문의 내역을 불러오는 중…</div>`;
  const list = await loadInquiries(true);
  list.filter(q => q.status === 'answered').forEach(q => store('zk_seen_' + q.id, 1));
  renderNav();
  app().innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Inquiry · ${list.length}</div><h1>1:1 문의</h1></div>
    <div class="inq-acts">${window.KAKAO_CHANNEL_URL ? `<a class="btn kakao-btn" href="${esc(window.KAKAO_CHANNEL_URL)}" target="_blank" rel="noopener">${KAKAO_ICON}카카오톡 문의</a>` : ''}<a class="btn pri" href="#/inquiries/new">새 문의 작성</a></div></div>
  ${S.notices?.length ? `<a class="inq-notice" href="#/notices"><span class="k">공지</span><span class="t">${esc(S.notices[0].title)}</span><span class="go">공지 전체 보기 →</span></a>` : ''}
  <ul class="inq-guide">
    ${window.KAKAO_CHANNEL_URL ? '<li><b>빠른 질문</b>(재고, 출고일, 호환 여부)은 <b>카카오톡 채팅</b>이 가장 빨라요.</li>' : ''}
    <li><b>교환·반품·불량, 대량 견적, 세금계산서</b>처럼 기록이 필요한 문의는 [새 문의 작성]으로 남겨 주세요. 답변이 달리면 메일로 알려 드립니다.</li>
  </ul>
  ${!list.length ? '<div class="empty">아직 문의 내역이 없습니다.</div>' : `
  <div class="notices">${list.map((q, i) => `
    <details class="ntc" ${i === 0 ? 'open' : ''}>
      <summary><span class="badge ${INQ_ST[q.status][1]}">${INQ_ST[q.status][0]}</span><span class="cat-tag">${esc(q.category)}</span><span class="tt">${esc(q.title)}</span><span class="dt">${fmtDT(q.created_at).slice(0, 10)}</span></summary>
      <div class="bd">${q.orders?.order_no ? `<div class="small mut">관련 주문 ${esc(q.orders.order_no)}</div>` : ''}${esc(q.body)}</div>
      ${q.answer ? `<div class="ans"><b>답변</b> <span class="small mut">${fmtDT(q.answered_at)}</span><div>${esc(q.answer)}</div></div>` : ''}
    </details>`).join('')}</div>`}`;
}

async function viewInquiryNew(params) {
  const orders = await loadOrders().catch(() => []);
  const oid = +params.get('order') || '', cat = params.get('cat') || (oid ? '배송' : '기타');
  const pid = +params.get('product'), p = pid && product(pid);
  app().innerHTML = `
  <a class="back" href="#/inquiries">← 문의 내역</a>
  <div class="page-head" style="padding-top:16px"><div><div class="eyebrow">New Inquiry</div><h1>새 문의 작성</h1></div></div>
  <form id="qf" class="panel inq-form" novalidate>
    <div class="grid2">
      <div class="field"><label>문의 유형<em>*</em></label><select name="category">${INQ_CATS.map(c => `<option ${c === cat ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="field"><label>관련 주문</label><select name="order_id"><option value="">선택 안 함</option>${orders.filter(o => o.status !== 'cancelled').map(o => `<option value="${o.id}" ${o.id === oid ? 'selected' : ''}>${esc(o.order_no)} · ${fmtDT(o.created_at).slice(0, 10)} · ${won(o.total)}원</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>제목<em>*</em></label><input name="title" value="${p ? esc(p.name) + ' 대량 구매 견적 요청' : ''}"></div>
    <div class="field"><label>내용<em>*</em></label><textarea name="body" rows="8" placeholder="${cat === '대량 견적' ? '필요한 옵션별 수량과 희망 납기를 적어 주세요.' : '상품명·옵션, 문제 내용을 자세히 적어 주세요.'}">${p ? `상품: ${p.name}
옵션별 수량: 
희망 납기: ` : ''}</textarea>
      <span class="hint">불량·파손 사진은 카카오톡 채널로 주문번호와 함께 보내 주세요.</span></div>
    <button class="btn pri" type="submit">문의 등록</button><div class="err" id="qerr"></div>
  </form>`;
  $('#qf').onsubmit = async e => {
    e.preventDefault();
    const f = e.target, title = f.title.value.trim(), body = f.body.value.trim();
    if (!title || !body) return $('#qerr').textContent = '제목과 내용을 입력해 주세요.';
    const btn = f.querySelector('button'); btn.disabled = true;
    try {
      await api.addInquiry({ category: f.category.value, order_id: +f.order_id.value || null, title, body });
      toast('문의를 등록했습니다. 답변이 달리면 메일로 알려 드립니다.', 3500);
      S.inquiries = null; location.hash = '#/inquiries';
    } catch (err) { $('#qerr').textContent = errMsg(err); btn.disabled = false; }
  };
}

// ---------------------------------------------------------------- 라우터
const isPolicy = () => /^#\/(privacy|terms)$/.test(location.hash);

async function route() {
  if (RECOVERY) return;
  if (/access_token=|error_description=/.test(location.hash)) return;
  if (isPolicy()) { window.scrollTo(0, 0); return viewPolicy(location.hash.slice(2)); }
  if (!S.user) return guestRoute();
  if (S.dealer?.status !== 'approved') return;
  renderNav();
  window.scrollTo(0, 0);
  const full = location.hash.replace(/^#/, '') || '/';
  const [h, qs] = full.split('?');
  if (!GATE_SKIP(h) && needBrand()) return viewGate();
  try {
    if (h === '/brand') viewGate();
    else if (h.startsWith('/p/')) viewProduct(h.slice(3), new URLSearchParams(qs || '').get('v'));
    else if (h.startsWith('/kit/')) viewKit(h.slice(5));
    else if (h === '/products') viewHome();
    else if (h === '/cart') viewCart();
    else if (h === '/orders') await viewOrders();
    else if (h === '/notices') viewNotices();
    else if (h === '/me') viewMe();
    else if (h === '/inquiries') await viewInquiries();
    else if (h === '/inquiries/new') await viewInquiryNew(new URLSearchParams(qs || ''));
    else if (h.startsWith('/done/')) await viewDone(decodeURIComponent(h.slice(6)));
    else viewHome();
  } catch (e) {
    app().innerHTML = `<div class="empty">문제가 발생했습니다.<br><span class="small">${esc(errMsg(e))}</span><br><button class="btn" onclick="location.reload()">새로고침</button></div>`;
  }
}

// ---------------------------------------------------------------- 브랜드
// 켜진 브랜드가 2개 이상이면 처음 한 번 고르고, 그 브랜드 상품·배너만 보여 줌 (하나뿐이면 선택 화면 없음)
const DEF_BRAND = '지커';
const brandKey = () => 'zk_brand_' + (S.user?.id || 'guest');
const brandOf = x => x.brand || DEF_BRAND;
const inBrand = x => S.brands.length < 2 && !S.brand ? true : brandOf(x) === S.brand;
const kitInBrand = k => (k.slots || []).map(s => product((s.product_ids || [s.product_id])[0])).filter(Boolean).every(inBrand);
function brandLabel() {
  const b = S.brands.find(x => x.name === S.brand);
  return b ? [b.name, b.car].filter(Boolean).join(' ') : '지커 7X';
}
// 회원: 전에 고른 것 → 취급 브랜드가 하나면 그것 / 비회원: 전에 고른 것
function pickBrand() {
  const on = S.brands.map(b => b.name), ok = b => on.includes(b) ? b : null;
  const mine = (S.dealer?.brands || []).filter(b => on.includes(b));
  S.brand = on.length < 2 ? on[0] || null
    : ok(store(brandKey())) || (mine.length === 1 ? mine[0] : null) || (S.dealer && !mine.length ? ok(store('zk_brand_guest')) : null);
  renderSwitch();
}
const needBrand = () => S.brands.length > 1 && !S.brand;
const GATE_SKIP = h => /^\/(brand|p\/|kit\/|cart|orders|notices|me|inquiries|done\/)/.test(h);
function renderSwitch() {
  const b = $('#swb'); if (!b) return;
  b.hidden = S.brands.length < 2 || !S.brand;
  b.textContent = b.hidden ? '' : brandLabel() + ' · 바꾸기';
}
function viewGate() {
  const mine = (S.dealer?.brands || []).filter(b => S.brands.some(x => x.name === b));
  const list = mine.length > 1 ? S.brands.filter(b => mine.includes(b.name)) : S.brands;
  app().innerHTML = `
  <div class="gate">
    <h1>어떤 브랜드를 취급하세요?</h1>
    <p>고른 브랜드 상품만 모아서 보여 드려요.</p>
    <div class="gate-list">${list.map(b => `
      <button type="button" data-brand="${esc(b.name)}" class="${b.name === S.brand ? 'on' : ''}"><span class="gph">${b.image ? `<img src="${img(b.image)}" alt="">` : ''}</span><b>${esc(b.name)}</b><span class="gcar">${esc(b.car || '')}</span></button>`).join('')}</div>
    ${S.user ? '' : '<a class="btn ghost gate-login" href="#/login">이미 회원이에요 · 로그인</a>'}
  </div>`;
  $$('[data-brand]').forEach(b => b.onclick = () => {
    S.brand = b.dataset.brand; store(brandKey(), S.brand);
    S.homeCat = null; S.filter = '전체'; S.pub = []; renderSwitch();
    const to = S.user ? '#/' : '#/products';
    if (location.hash === to) route(); else location.hash = to;
  });
}
document.addEventListener('click', e => { if (e.target.closest('[data-swb]')) location.hash = '#/brand'; });

// 로그인 전: 상품 목록·상세만 비회원으로 열람, 나머지는 로그인/가입 화면
const GUEST_OK = h => h === '/products' || h.startsWith('/p/');
async function guestRoute() {
  let h = (location.hash.replace(/^#/, '') || '/').split('?')[0];
  if (S.brands.length > 1 && (h === '/brand' || ((h === '/' || h === '/products') && needBrand()))) { S.guest = false; renderNav(); window.scrollTo(0, 0); return viewGate(); }
  if (S.brands.length > 1 && h === '/') h = '/products';     // 브랜드를 고른 적이 있으면 바로 그 브랜드 홈
  if (!GUEST_OK(h)) { S.guest = false; renderNav(); return viewAuth(h === '/signup' ? 'signup' : 'login'); }
  if (!S.guest) {
    app().innerHTML = `<div class="loading">불러오는 중…</div>`;
    try {
      const [c, b] = await Promise.all([api.publicCatalog(), api.banners().catch(() => [])]);
      c.variants.forEach(v => { if (v.stock == null) v.stock = v.in_stock ? 1 : 0; });   // 비회원은 재고 수량 대신 있음/없음만
      Object.assign(S, c, { settings: {}, guest: true, banners: b, kits: [] });
    }
    catch (e) { return viewAuth('login'); }
  }
  renderNav();
  window.scrollTo(0, 0);
  if (h === '/products') return viewHome();
  viewProduct(h.slice(3), new URLSearchParams((location.hash.split('?')[1]) || '').get('v'));
}

async function boot() {
  app().innerHTML = `<div class="loading">불러오는 중…</div>`;
  api.publicInfo().then(i => { S.info = { ...S.info, ...i }; renderFooter(); }).catch(() => renderFooter());
  try {
    [S.user, S.brands] = await Promise.all([api.user(), api.brands()]);
    pickBrand();
    if (RECOVERY && S.user) return viewNewPassword();
    if (isPolicy()) { renderNav(); route(); if (!S.user) return; }
    if (!S.user) return guestRoute();
    S.guest = false;
    renderFooter();
    S.dealer = await api.dealer(S.user.id);
    renderNav();
    if (!S.dealer) return viewNotice('계정 정보를 찾을 수 없습니다', '관리자에게 문의해 주세요.');
    if (S.dealer.status === 'pending') return viewNotice('가입 신청이 완료되었습니다', `<b>${esc(S.dealer.company)}${S.dealer.branch ? ' ' + esc(S.dealer.branch) : ''}</b> 가입 승인 대기 중입니다.<br>승인이 완료되면 <b>${esc(S.dealer.email)}</b>로 안내 메일을 보내드리며,<br>이후 공급가 확인과 주문이 가능합니다.<br>승인과 함께 <b>첫 구매 지원금 5,000P</b>가 들어가요.<span class="mail-tip"><b>메일이 안 보이면 스팸함을 확인해 주세요.</b><br><b>${esc(S.info.biz_email || 'bringgoglobal@gmail.com')}</b>을 주소록(수신 허용)에 추가해 두시면 승인·주문·배송·입고 안내를 놓치지 않아요.</span>`);
    if (S.dealer.status === 'rejected') return viewNotice('가입이 승인되지 않았습니다', '자세한 내용은 관리자에게 문의해 주세요.');
    pickBrand();
    Object.assign(S, await api.catalog());
    await syncCart();
    await handlePayReturn();
    const [ns, rs, bs] = await Promise.allSettled([api.notices(), api.myRestock(), api.banners(), loadOrders(), loadInquiries(), S.products.some(p => p.preorder) ? api.preorders().then(r => { S.pre = r; }) : null]);
    S.banners = bs.status === 'fulfilled' ? bs.value : [];
    S.restock = new Set(rs.status === 'fulfilled' ? rs.value : []);
    S.notices = ns.status === 'fulfilled' ? ns.value : [];
    await route();
    // 로그인 직후 어느 화면에 도착하든 필독 공지 팝업 (홈이 아닌 화면이어도)
    noticePopup();
  } catch (e) {
    app().innerHTML = `<div class="empty">연결에 실패했습니다.<br><span class="small">${esc(errMsg(e))}</span><br><button class="btn" onclick="location.reload()">새로고침</button></div>`;
  }
}

// 화면 가로 폭(스크롤바 제외) → 홈 배너·카테고리 줄을 화면 끝까지 꽉 채울 때 사용
const setVW = () => document.documentElement.style.setProperty('--vw', document.documentElement.clientWidth + 'px');
setVW(); window.addEventListener('resize', setVW); new ResizeObserver(setVW).observe(document.body);
window.addEventListener('hashchange', route);
if (!DEMO) sb.auth.onAuthStateChange(ev => {
  if (ev === 'PASSWORD_RECOVERY') { RECOVERY = true; setTimeout(boot, 0); }
  if (ev === 'SIGNED_OUT' && S.user) { S.user = null; boot(); }
});
boot();
