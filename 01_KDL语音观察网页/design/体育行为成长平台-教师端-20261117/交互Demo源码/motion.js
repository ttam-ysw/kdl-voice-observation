const teacherPageMotion = new WeakMap();
const teacherDialogs = new WeakMap();

function teacherMotionPreference() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)");
}

function animateTeacherTab(page) {
  const scroll = page.querySelector(".scroll");
  const bounds = scroll?.getBoundingClientRect();
  const content = [...(scroll?.children || [])].flatMap(block =>
    block.classList.contains("stack") ? [...block.children] : [block]
  ).filter(block => {
    const box = block.getBoundingClientRect();
    return box.height > 0 && box.bottom > bounds.top && box.top < bounds.bottom;
  });
  const parts = [page.querySelector(".topbar"), ...content].filter(Boolean);
  return parts.map((part, index) => part.animate([
    { opacity: 0, transform: "translateY(8px)" },
    { opacity: 1, transform: "translateY(-1px)", offset: 0.82 },
    { opacity: 1, transform: "translateY(0)" }
  ], {
    duration: 190, delay: Math.min(index, 6) * 36,
    easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards"
  }));
}

// Adapt the shared KDL page transition's 480 ms push and 300 ms pop.
// This standalone demo animates the live page, so it needs no visual clones.
function playTeacherTransition(phone, { from, to, kind } = {}) {
  teacherPageMotion.get(phone)?.cancel();
  const page = phone?.querySelector(":scope > .screen");
  const preference = teacherMotionPreference();
  if (!page?.animate || !from || !to || from === to || preference?.matches) return;

  const timing = {
    duration: kind === "expand" ? 460 : kind === "right" ? 300 : 480,
    easing: kind === "expand" ? "cubic-bezier(.18,.76,.28,1)" : "cubic-bezier(.2,.8,.2,1)",
    fill: "none"
  };
  let frames;
  if (kind === "expand") {
    frames = [
      { clipPath: "inset(39% 31% round 22px)", opacity: 0.35 },
      { clipPath: "inset(0 round 0)", opacity: 1 }
    ];
  } else if (kind === "left" || kind === "right") {
    frames = [
      { transform: kind === "left" ? "translateX(100%)" : "translateX(-28%)" },
      { transform: "translateX(0)" }
    ];
  } else if (kind !== "stagger") {
    return;
  }

  const animations = kind === "stagger" ? animateTeacherTab(page) : [page.animate(frames, timing)];
  if (!animations.length) return;
  const cancel = () => animations.forEach(animation => animation.cancel());
  const motion = { cancel };
  const onPreference = () => { if (preference.matches) cancel(); };
  teacherPageMotion.set(phone, motion);
  page.dataset.teacherTransition = kind;
  preference?.addEventListener?.("change", onPreference);
  const clean = () => {
    preference?.removeEventListener?.("change", onPreference);
    if (teacherPageMotion.get(phone) !== motion) return;
    teacherPageMotion.delete(phone);
    delete page.dataset.teacherTransition;
  };
  Promise.allSettled(animations.map(animation => animation.finished)).then(clean);
}

// Layout follows KdlConfirmDialog and the shared solid, 22 px dialog surface.
// Content is always laid out at its final size.
function showTeacherDialog(phone, { title, body, confirmLabel = "确认", cancelLabel = "取消", confirm } = {}) {
  teacherDialogs.get(phone)?.(false);
  const page = phone.querySelector(":scope > .screen");
  const trigger = document.activeElement;
  const previousInert = page?.inert;
  const layer = document.createElement("div");
  layer.className = "teacher-dialog-layer";
  layer.innerHTML = '<section class="teacher-dialog" role="dialog" aria-modal="true" aria-labelledby="teacher-dialog-title" aria-describedby="teacher-dialog-content">' +
    '<h2 id="teacher-dialog-title"></h2><div class="teacher-dialog-content" id="teacher-dialog-content"></div>' +
    '<div class="teacher-dialog-actions"><button type="button" class="btn teacher-dialog-cancel"></button>' +
    '<button type="button" class="btn red teacher-dialog-confirm"></button></div></section>';
  const heading = layer.querySelector("#teacher-dialog-title");
  const content = layer.querySelector("#teacher-dialog-content");
  const cancelButton = layer.querySelector(".teacher-dialog-cancel");
  const confirmButton = layer.querySelector(".teacher-dialog-confirm");
  heading.textContent = title || "确认操作";
  content.textContent = body || "";
  cancelButton.textContent = cancelLabel;
  confirmButton.textContent = confirmLabel;

  function close(accepted = false) {
    if (!layer.isConnected) return;
    layer.remove();
    if (teacherDialogs.get(phone) === close) teacherDialogs.delete(phone);
    if (page?.isConnected) page.inert = previousInert;
    if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    if (accepted) confirm?.();
  }

  if (page) page.inert = true;
  phone.append(layer);
  teacherDialogs.set(phone, close);
  cancelButton.addEventListener("click", () => close());
  confirmButton.addEventListener("click", () => close(true));
  layer.addEventListener("click", event => { if (event.target === layer) close(); });
  layer.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
    if (event.key === "Tab") {
      event.preventDefault();
      (document.activeElement === cancelButton ? confirmButton : cancelButton).focus();
    }
  });
  cancelButton.focus({ preventScroll: true });
  return () => close();
}
