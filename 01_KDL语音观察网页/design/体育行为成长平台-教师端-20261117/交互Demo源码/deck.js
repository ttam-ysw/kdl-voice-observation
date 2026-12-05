/* M027 mobile-v1 faces and the established fan geometry from cards/geometry.ts. */
const studentDeckView = (() => {
  const cardColors = ["green", "blue", "red"];
  const glide = "cubic-bezier(.4,0,.18,1)";
  const land = "cubic-bezier(.16,1,.3,1)";
  const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clean = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[char]);
  let cards = [];
  let page = 0;
  let signature = "";
  let previousEntrance = "";
  let selectedCard = null;
  let observer = null;

  function fanPoses(width, height, w, h, count) {
    if (!count) return [];
    const spread = Math.min(55, Math.max(0, (width - w - 24 - 2 * Math.sin(Math.PI / 15) * (h * .9 + 40)) / Math.max(1, count - 1)));
    const raw = Array.from({length:count}, (_, layer) => {
      const angle = count === 1 ? 0 : (layer / (count - 1) - .5) * Math.min(24, (count - 1) * 12);
      const left = layer * spread;
      const top = Math.abs(angle) * 1.2;
      const radians = angle * Math.PI / 180;
      const c = Math.cos(radians);
      const s = Math.sin(radians);
      const origin = h * .9;
      const envelope = [0, -40].flatMap(pull => [[0,0],[w,0],[0,h],[w,h]].map(([x,y]) => ({
        x:left + w / 2 + (x - w / 2) * c - (y - origin + pull) * s,
        y:top + origin + (x - w / 2) * s + (y - origin + pull) * c
      })));
      return {left, top, angle, layer, envelope};
    });
    const points = raw.flatMap(pose => pose.envelope);
    const minX = Math.min(0, ...points.map(point => point.x));
    const maxX = Math.max(0, ...points.map(point => point.x));
    const minY = Math.min(0, ...points.map(point => point.y));
    const maxY = Math.max(0, ...points.map(point => point.y));
    const dx = (width - (maxX - minX)) / 2 - minX;
    const dy = Math.max(6, (height - (maxY - minY)) / 2) - minY;
    return raw.map(({left, top, angle, layer}) => ({left:left + dx, top:top + dy, angle, layer}));
  }

  function face(card, side) {
    return '<span class="kdl-pick-face" data-side="' + side + '" data-tone="' + card.tone + '"' +
      (card.selected ? ' data-selected' : '') + ' aria-hidden="' + (side === "back") + '">' +
      '<small>' + clean(card.name) + '</small><strong>' + clean(card.number) + '</strong>' +
      '<em>' + (card.selected ? '✓ 已选择' : '点按选择') + '</em></span>';
  }

  function cardMarkup(card) {
    return '<button type="button" class="person-card kdl-pick-card' + (card.selected ? ' selected' : '') +
      '" role="checkbox" aria-checked="' + card.selected + '" aria-pressed="' + card.selected + '" data-action="person" data-value="' +
      card.index + '" aria-label="' + clean(card.number + '号 ' + card.name + '，' +
      (card.selected ? '已选择' : '点按选择')) + '" style="--pull:' + (card.selected ? '-32px' : '0px') + '">' +
      '<span class="kdl-pick-turn">' + face(card,"front") + '</span></button>';
  }

  function pageMarkup() {
    const first = page * 5;
    const last = Math.min(first + 5, cards.length);
    const maxPages = Math.ceil(cards.length / 5);
    const paging = maxPages <= 1 ? "" : '<div class="kdl-pick-paging">' +
      (maxPages === 2 ? '<button type="button" data-deck-page="' + (1 - page) + '">翻转</button>' :
        '<button type="button" data-deck-page="' + (page - 1) + '"' + (page === 0 ? ' disabled' : '') + '>上一组</button>' +
        '<button type="button" data-deck-page="' + (page + 1) + '"' + (page === maxPages - 1 ? ' disabled' : '') + '>下一组</button>') + '</div>';
    const range = cards.length ? (first + 1) + '–' + last + ' / ' + cards.length : '0 / 0';
    return '<div class="kdl-pick-toolbar"><span class="kdl-pick-range" role="status">' +
      '候选对象 ' + range + '</span>' + paging + '</div><div class="kdl-pick-fan" aria-label="候选学生卡牌">' +
      cards.slice(first,last).map(cardMarkup).join("") + '</div>';
  }

  function render({students, selected=[], active}) {
    const nextSignature = JSON.stringify(students.map(student => [student.name, student.number]));
    if (signature !== nextSignature) {
      page = Math.max(0, Math.floor(students.findIndex((student, index) => (student.index ?? index) === active) / 5));
      signature = nextSignature;
    }
    cards = students.map((student, slot) => {
      const index = Number.isInteger(student.index) ? student.index : slot;
      return {index,name:student.name,number:student.number ?? index + 1,
        tone:cardColors.includes(student.tone) ? student.tone : cardColors[slot % cardColors.length],
        selected:selected.includes(index)};
    });
    return '<section class="kdl-pick-deck" aria-label="选择观察对象">' + pageMarkup() + '</section>';
  }

  function layout(fan) {
    const elements = [...fan.querySelectorAll(".kdl-pick-card")];
    if (!elements.length || !fan.clientWidth) return [];
    const poses = fanPoses(fan.clientWidth, fan.clientHeight, elements[0].offsetWidth, elements[0].offsetHeight, elements.length);
    return elements.map((element,index) => {
      const pose = poses[index];
      element.style.setProperty("--left", pose.left + "px");
      element.style.setProperty("--top", pose.top + "px");
      element.style.setProperty("--angle", pose.angle + "deg");
      element.style.setProperty("--layer", String(pose.layer));
      return {element,pose};
    });
  }

  function motion(element, frames, options) {
    if (reduceMotion() || !element.animate) return Promise.resolve();
    const effect = element.animate(frames, {...options,fill:"both"});
    return effect.finished.catch(() => {}).then(() => effect.cancel());
  }

  function deal(fan, items) {
    if (reduceMotion() || !items.length || !items[0].element.animate) return;
    fan.inert = true;
    const finished = [...items].reverse().map(({element,pose},index) => {
      const pull = element.getAttribute("aria-checked") === "true" ? -32 : 0;
      const transform = (offset,angle) => 'translateX(' + offset + 'px) rotate(' + angle + 'deg) translateY(' + pull + 'px)';
      return motion(element, [
        {transform:transform(fan.clientWidth - pose.left + 100,0),offset:0,easing:glide},
        {transform:transform(8,pose.angle * .85),offset:.72,easing:land},
        {transform:transform(-2,pose.angle + .4),offset:.9,easing:land},
        {transform:transform(0,pose.angle),offset:1}
      ], {duration:560,delay:index * 70});
    });
    void Promise.all(finished).then(() => { fan.inert = false; });
  }

  function mount(root) {
    observer?.disconnect();
    observer = null;
    const fan = root.querySelector(".kdl-pick-fan");
    if (!fan) {
      previousEntrance = "";
      selectedCard = null;
      return;
    }
    const items = layout(fan);
    const firstRender = previousEntrance !== signature;
    previousEntrance = signature;
    if (firstRender && !selectedCard) deal(fan, items);
    if (selectedCard) {
      const snapshot = selectedCard;
      selectedCard = null;
      const match = items.find(({element}) => element.dataset.value === snapshot.index);
      if (match) {
        const style = getComputedStyle(match.element).transform;
        if (style !== snapshot.transform) void motion(match.element, [
          {transform:snapshot.transform}, {transform:style}
        ], {duration:500,easing:"cubic-bezier(.2,1.35,.3,1)"});
        if (snapshot.restoreFocus) match.element.focus({preventScroll:true});
      }
    }
    if (typeof ResizeObserver === "function") {
      observer = new ResizeObserver(() => layout(fan));
      observer.observe(fan);
    }
  }

  async function flip(deck, target) {
    const fan = deck.querySelector(".kdl-pick-fan");
    const total = Math.ceil(cards.length / 5);
    if (!fan || fan.hasAttribute("data-flipping") || target === page || target < 0 || target >= total) return;
    const forward = target > page ? 1 : -1;
    const nextPage = cards.slice(target * 5,target * 5 + 5);
    fan.setAttribute("data-flipping","");
    fan.inert = true;
    deck.querySelectorAll("[data-deck-page]").forEach(button => button.disabled = true);
    const elements = [...fan.querySelectorAll(".kdl-pick-card")].reverse();
    await Promise.all(elements.map(async (element,i) => {
      const next = nextPage[elements.length - 1 - i];
      const turn = element.querySelector(".kdl-pick-turn");
      if (next) turn.insertAdjacentHTML("beforeend",face(next,"back"));
      const angle = element.style.getPropertyValue("--angle");
      const oldPull = Number.parseInt(element.style.getPropertyValue("--pull"),10) || 0;
      const newPull = next?.selected ? -32 : 0;
      const pose = (lift,pull) => 'rotate(' + angle + ') translateY(' + (lift + pull) + 'px)';
      const options = {duration:600,delay:i * 85};
      await Promise.all([
        motion(element,[
          {transform:pose(0,oldPull),offset:0,easing:glide},
          {transform:pose(-56,newPull)+' scale(1.045)',offset:.28},
          {transform:pose(-28,newPull)+' scale(1.02)',offset:.62,easing:land},
          {transform:pose(0,newPull),opacity:next?1:0,offset:1}
        ],options),
        motion(turn,[{transform:"rotateY(0deg)",offset:0,easing:glide},
          {transform:"rotateY(" + (180 * forward) + "deg)",offset:.82},
          {transform:"rotateY(" + (180 * forward) + "deg)",offset:1}],options)
      ]);
      turn.style.transform = "rotateY(" + (180 * forward) + "deg)";
      if (!next) element.style.opacity = "0";
    }));
    if (!deck.isConnected) return;
    page = target;
    deck.innerHTML = pageMarkup();
    mount(deck);
    deck.querySelector("[data-deck-page]:not(:disabled)")?.focus({preventScroll:true});
  }

  document.addEventListener("click", event => {
    const card = event.target.closest?.(".kdl-pick-card");
    if (card) selectedCard = {index:card.dataset.value,transform:getComputedStyle(card).transform,restoreFocus:card === document.activeElement};
    const paging = event.target.closest?.("[data-deck-page]");
    if (paging) void flip(paging.closest(".kdl-pick-deck"), Number(paging.dataset.deckPage));
  }, true);

  return {render,mount};
})();

const renderStudentDeck = studentDeckView.render;
const mountStudentDeck = studentDeckView.mount;
