import { createCardRelocation } from './card-relocation.js';
import { element } from './components.js';
import { createOnlineStudentDeck } from './online-student-deck.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const tone = (classroom, id) => ['green', 'blue', 'red'][Math.max(0, classroom.students.findIndex(student => student.id === id)) % 3];
function graphic(kind, className = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 64 32');
  svg.setAttribute('class', 'online-handoff-graphic ' + className); svg.setAttribute('aria-hidden', 'true');
  const paths = kind === 'person' ? ['M32 4a6 6 0 1 0 0 12a6 6 0 1 0 0-12', 'M20 29v-3a12 10 0 0 1 24 0v3']

    : kind === 'left' ? ['M57 16H7', 'M19 6L7 16L19 26'] : ['M7 16H57', 'M45 6L57 16L45 26'];
  for (const [index, d] of paths.entries()) { const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', d); if (!index) path.classList.add('arrow-stem'); svg.append(path); }
  return svg;
}

/** One surface with persistent card and row identities. Commands confirm ownership;
 * layout reconciliation only moves those existing elements. */
export function createHandoffStage({ classroom, member, memberName, pageState = {}, command, onChanged, onDelegated }) {
  const root = element('section', { className: 'online-handoff-stage', testId: 'online-handoff-stage' });
  const incoming = element('section', { className: 'online-handoff-incoming', testId: 'online-handoffs', 'aria-label': '交接消息', tabindex: '0' });
  const compose = element('section', { className: 'online-handoff-compose' });
  const error = element('p', { className: 'online-error', role: 'alert' });
  const footer = element('footer', { className: 'online-handoff-sendbar' });
  root.append(incoming, compose, error, footer);
  const movement = createCardRelocation(), rows = new Map(), cards = new Map(), effects = new Set();
  let alive = true, writing = false, selectedId = null, recipient = pageState.recipient || '', deck, route = null;
  let outgoingOrder = [];
  const pending = () => classroom.handoffs.filter(item => item.status === 'pending' && (item.fromMemberId === member.id || item.toMemberId === member.id));
  const mine = () => classroom.students.filter(student => classroom.assignments.some(item => item.studentId === student.id && item.memberId === member.id));
  const available = () => mine().filter(student => student.id !== selectedId && !pending().some(h => h.studentIds.includes(student.id)));
  const descriptors = () => available().map(student => ({ id: student.id, number: student.number, name: student.name, tone: tone(classroom, student.id), caption: '点按发送', testId: 'online-send-' + student.id }));
  const capture = extra => movement.capture([...deck.element.querySelectorAll('.candidate-card'), ...incoming.children, ...(extra || [])]);
  function button(text, id, run, kind = '') {
    const node = element('button', { type: 'button', className: 'online-button ' + kind, text, testId: id });
    node.dataset.press = 'soft'; node.addEventListener('click', () => { if (!writing && alive) void run(node); }); return node;
  }
  function person(name, self = false) {
    const node = element('div', { className: 'online-handoff-person' + (self ? ' is-self' : '') });
    const avatar = element('span', { className: 'online-person-avatar' }); avatar.append(graphic('person'));
    node.append(avatar, element('strong', { text: self ? '我' : name })); return node;
  }
  function prepareCard(student, node) {
    const remembered = cards.get(student.id);
    node ||= (remembered?.dataset.studentId === student.id ? remembered : null) || element('button', { type: 'button', className: 'subject-card candidate-card' });
    node.classList.add('is-transfer-card'); node.dataset.studentId = student.id; node.dataset.subject = student.id;
    node.dataset.testid = 'online-send-' + student.id; node.dataset.motion = 'none';
    let turn = node.querySelector('.card-turn'); if (!turn) { turn = element('span', { className: 'card-turn' }); node.append(turn); }
    for (const side of [0, 1]) {
      let face = turn.children[side];
      if (!face) { face = element('span'); face.append(element('small'), element('strong'), element('em')); turn.append(face); }
      face.className = 'card-face ' + (side ? 'face-back' : 'face-front') + ' tone-' + tone(classroom, student.id);
      face.dataset.faceSubject = student.id; face.children[0].className = 'card-corner'; face.children[0].textContent = student.name;
      face.children[1].textContent = student.number; face.children[2].textContent = '学生卡';
    }
    node.setAttribute('aria-label', student.number + '号 ' + student.name); cards.set(student.id, node); return node;
  }
  function slot(kind = '') { return element('div', { className: 'online-handoff-card-slot ' + kind }); }
  function attachCard(id, destination, node) {
    const student = classroom.students.find(s => s.id === id); if (!student) return;
    const card = prepareCard(student, node); destination.append(card); card.removeAttribute('style'); card.hidden = false; card.disabled = true;
    return card;
  }
  function arrowButton(action, direction, label, handoff, row) {
    const node = button('', 'online-handoff-' + action + '-' + handoff.id, () => respond(handoff, action, row), 'online-handoff-arrow-button ' + action);
    node.setAttribute('aria-label', label + '学生卡'); node.title = label;
    node.append(graphic(direction), element('small', { text: label })); return node;
  }
  function fillRow(row, handoff) {
    const receiving = handoff.toMemberId === member.id;
    row.classList.remove('online-handoff-route'); row.removeAttribute('data-sending'); row.dataset.direction = receiving ? 'incoming' : 'outgoing'; row.dataset.testid = 'online-handoff-card-' + handoff.id;
    row.replaceChildren(); const holder = element('div', { className: 'online-handoff-mini-fan' });
    holder.title = handoff.studentIds.map(id => { const s = classroom.students.find(s => s.id === id); return s ? s.number + '号 ' + s.name : id; }).join('、');
    for (const [index, id] of handoff.studentIds.entries()) { const place = slot(); place.style.setProperty('--stack', String(index)); holder.append(place); attachCard(id, place); }
    if (handoff.studentIds.length > 1) holder.append(element('small', { className: 'online-handoff-stack-count', text: '×' + handoff.studentIds.length, 'aria-label': handoff.studentIds.length + '张学生卡：' + holder.title }));
    if (receiving) row.append(person(memberName(handoff.fromMemberId)), arrowButton('decline', 'left', '退回', handoff, row), holder, arrowButton('accept', 'right', '接收', handoff, row), person('', true));
    else {
      const waiting = element('small', { className: 'online-handoff-waiting', text: '待接收' });
      row.append(person('', true), arrowButton('cancel', 'left', '撤回', handoff, row), waiting, holder, person(memberName(handoff.toMemberId)));
    }
  }
  function reconcileRows() {
    const list = pending();
    for (const [id, row] of rows) if (!list.some(h => h.id === id)) { row.remove(); rows.delete(id); }
    const sorted = [...list].sort((a, b) => {
      const ai = outgoingOrder.indexOf(a.id), bi = outgoingOrder.indexOf(b.id);
      return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
    });
    for (const h of sorted) {
      let row = rows.get(h.id);
      if (!row) { row = element('article', { className: 'online-handoff-card online-handoff-message' }); rows.set(h.id, row); fillRow(row, h); }
      incoming.append(row);
    }
    if (route) incoming.prepend(route);
  }
  function restoreFan(adopted = new Map()) { deck.setCards(descriptors(), adopted); }
  function buildRoute(node, id) {
    route = element('article', { className: 'online-handoff-card online-handoff-message online-handoff-route', testId: 'online-handoff-route' });
    const staged = slot('online-handoff-staged'); staged.dataset.testid = 'online-handoff-staged';
    attachCard(id, staged, node).disabled = false;
    const target = element('label', { className: 'online-handoff-recipient' });
    const select = element('select', { testId: 'online-handoff-target', 'aria-label': '接手观察员' });
    const recipients = classroom.members.filter(item => item.memberId !== member.id && item.observation.state !== 'completed' && (classroom.status === 'open' || item.observation.startedAt));
    if (!recipients.some(item => item.memberId === recipient)) recipient = recipients[0]?.memberId || '';
    if (!recipients.length) select.append(element('option', { value: '', text: '暂无接手者' }));
    for (const item of recipients) select.append(element('option', { value: item.memberId, text: memberName(item.memberId) }));
    select.value = recipient;
    select.addEventListener('change', () => { recipient = select.value; pageState.recipient = recipient; updateSend(); });
    target.append(graphic('person'), select);
    route.append(staged, graphic('right', 'online-handoff-arrow is-ready'), target); incoming.prepend(route); incoming.scrollTop = 0;
    route.addEventListener('click', event => { if (event.target.closest('.online-handoff-staged') && !writing) void selectCard(null); });
  }
  function floatCard(node, finish) {
    node.classList.add('is-transfer-card');
    movement.float(node, root, () => { if (node.parentElement?.classList.contains('online-student-fan')) deck.updateLayout(); finish?.(); });
  }
  function returnToFan(node) {
    const fan = deck.element.querySelector('.online-student-fan');
    if (node.parentElement === fan) { movement.land(node); return; }
    // A batch can include cards on another group. Let those cards finish their
    // travel into the fan too, then park them off screen rather than strand them
    // in the surface or abruptly delete them halfway through the movement.
    const anchor = slot('online-handoff-return-anchor'); fan.prepend(anchor);
    node.removeAttribute('style'); anchor.append(node); node.hidden = false;
    node.classList.add('is-transfer-card');
    movement.land(node, () => { node.remove(); anchor.remove(); });
    if (!reduced()) {
      const effect = node.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: .68 }, { opacity: 0, offset: 1 }], { duration: 520, fill: 'both' });
      effects.add(effect); effect.finished.then(() => { node.style.opacity = '0'; }, () => {}).finally(() => { effects.delete(effect); effect.cancel(); });
    }
  }
  async function selectCard(id, clicked) {
    if (!alive || writing || id === selectedId) return;
    const old = selectedId, oldCard = old && cards.get(old), nextCard = clicked || (id && deck.getCard(id));
    if (id && !nextCard) return;
    const before = capture([oldCard, nextCard].filter(Boolean));
    movement.stop(before.keys());
    route?.remove(); route = null; selectedId = id; pageState.selectedId = id;
    // Pull the actual node out before reconciling the remaining fan.
    if (nextCard) { root.append(nextCard); cards.set(id, nextCard); }
    if (oldCard) { oldCard.removeAttribute('style'); oldCard.classList.remove('is-floating-card'); }
    restoreFan(oldCard ? new Map([[old, oldCard]]) : new Map());
    if (nextCard) buildRoute(nextCard, id);
    if (oldCard) returnToFan(oldCard);
    if (nextCard) floatCard(nextCard);
    updateSend(); await movement.settle(before);
  }
  async function animate(node, frames, duration = 420) {
    if (reduced() || !alive) return;
    const effect = node.animate(frames, { duration, easing: 'cubic-bezier(.22,.75,.2,1)', fill: 'forwards' }); effects.add(effect);
    await effect.finished.catch(() => {}); effects.delete(effect); effect.cancel();
  }
  function fadeRow(row) {
    const a = row.getBoundingClientRect(), b = root.getBoundingClientRect();
    Object.assign(row.style, { position: 'absolute', left: a.left - b.left + 'px', top: a.top - b.top + 'px', width: a.width + 'px', zIndex: '2', pointerEvents: 'none' });
    root.append(row);
    void animate(row, [{ opacity: 1 }, { opacity: 0 }], 200).then(() => row.remove());
  }
  async function respond(handoff, action, row) {
    writing = true; error.textContent = ''; row.dataset.state = 'saving'; updateSend();
    try {
      const result = await command('respondHandoff', { classId: classroom.id, handoffId: handoff.id, action });
      if (!alive) return; classroom = result.classroom; row.dataset.state = action;
      if (action === 'accept' || action === 'cancel') {
        const transferred = handoff.studentIds.map(id => cards.get(id)).filter(Boolean);
        const before = capture(transferred); before.delete(row); movement.stop(before.keys());
        for (const node of transferred) { node.removeAttribute('style'); node.classList.remove('is-floating-card'); root.append(node); }
        const list = available(), at = list.findIndex(s => handoff.studentIds.includes(s.id)); pageState.index = Math.max(0, Math.floor(at / 5));
        fadeRow(row); rows.delete(handoff.id);
        restoreFan(new Map(transferred.map(node => [node.dataset.studentId, node]))); reconcileRows();
        for (const node of transferred) returnToFan(node);
        await movement.settle(before, { duration: 600 });
      } else {
        await animate(row, [{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(-112%)', opacity: 0 }]);
        const before = capture(); row.remove(); rows.delete(handoff.id); reconcileRows(); await movement.settle(before, { duration: 360 });
      }
      onChanged?.();
    } catch (cause) { if (alive) { error.textContent = cause.message || '交接未完成，请重试。'; row.dataset.state = 'error'; } }
    finally { writing = false; updateSend(); }
  }
  deck = createOnlineStudentDeck({ cards: descriptors(), pageState, label: '', onSelect(card, node) {
    if (writing) { pageState.selectedId = selectedId; return; }
    void selectCard(card.id === selectedId ? null : card.id, node);
  } });
  deck.element.setAttribute('aria-label', '可发送的学生卡'); deck.element.dataset.testid = 'online-send-deck'; compose.append(deck.element);
  const send = button('发送', 'online-handoff-send', async () => {
    const id = selectedId, toMemberId = recipient; if (!id || !toMemberId || writing) return;
    writing = true; error.textContent = ''; root.dataset.motionState = 'sending'; updateSend();
    try {
      const result = await command('sendHandoff', { classId: classroom.id, studentIds: [id], toMemberId });
      if (!alive) return; classroom = result.classroom;
      const handoff = pending().find(h => h.fromMemberId === member.id && h.studentIds.includes(id));
      if (!handoff) throw Error('交接状态尚未更新，请刷新后查看。');
      const card = cards.get(id), before = movement.capture([card]); movement.stop([card]);
      const row = route; route = null; selectedId = null; pageState.selectedId = null;
      card.removeAttribute('style'); card.classList.remove('is-floating-card'); rows.set(handoff.id, row); outgoingOrder.unshift(handoff.id);
      fillRow(row, handoff); floatCard(card); updateSend();
      await movement.settle(before, { duration: 680 }); onChanged?.();
    } catch (cause) { if (alive) error.textContent = cause.message || '发送未完成，学生卡仍保留。'; }
    finally { writing = false; root.dataset.motionState = 'idle'; updateSend(); }
  }, 'online-round-send');
  footer.append(send);
  if (onDelegated) footer.append(button('代为交接', 'online-delegated-open', onDelegated, 'online-delegated-open'));
  function updateSend() {
    send.disabled = writing || !selectedId || !recipient || classroom.status === 'closed';
    for (const node of incoming.querySelectorAll('button.online-handoff-arrow-button,select')) node.disabled = writing;
    if (route) route.dataset.sending = String(writing);
    root.setAttribute('aria-busy', String(writing));
  }
  incoming.addEventListener('scroll', () => { pageState.incomingScroll = incoming.scrollTop; }, { passive: true });
  reconcileRows(); updateSend();
  requestAnimationFrame(() => { if (alive) { deck.updateLayout(); incoming.scrollTop = pageState.incomingScroll || 0; } });
  return { element: root, updateLayout: () => deck.updateLayout(), get working() { return writing || movement.active; },
    update(next) {
      if (!alive || writing) return;
      const returning = pending().filter(h => !next.handoffs.some(n => n.id === h.id && n.status === 'pending'))
        .flatMap(h => h.studentIds).filter(id => next.assignments.some(a => a.studentId === id && a.memberId === member.id))
        .map(id => cards.get(id)).filter(Boolean);
      const before = capture(returning); for (const node of returning) before.delete(node.closest('.online-handoff-message'));
      movement.stop(before.keys()); classroom = next; reconcileRows();
      if (selectedId && !mine().some(s => s.id === selectedId)) { route?.remove(); route = null; selectedId = null; pageState.selectedId = null; }
      restoreFan(new Map(returning.map(node => [node.dataset.studentId, node])));
      for (const node of returning) returnToFan(node);
      updateSend(); void movement.settle(before);
    },
    destroy() { alive = false; movement.destroy(); for (const effect of effects) effect.cancel(); deck.destroy(); root.remove(); },
  };
}
