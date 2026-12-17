import { PAGE_ASPECT, PAGE_COUNT, SECTIONS, pageSrc, thumbSrc } from "./content";

type Mode = "desktop" | "mobile";
type Dir = "next" | "prev";

interface Flip {
  direction: Dir;
  from: number;
  to: number;
  progress: number;
  curl: number;
  curlStart: number;
  dragging: boolean;
  animating: boolean;
  animFrom: number;
  animTo: number;
  animStart: number;
  animDur: number;
  velocity: number;
  lastProgress: number;
  lastT: number;
}

const NARROW = "(max-width: 820px)";
const ZOOM_STEPS = [1, 1.25, 1.5, 1.75, 2, 2.5];

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function must<T extends Element>(selector: string, root: ParentNode = document): T {
  const el = root.querySelector(selector);
  if (!el) throw new Error(`Missing ${selector}`);
  return el as T;
}

function anchorOf(page: number): number {
  if (page <= 1) return 1;
  if (page >= PAGE_COUNT) return PAGE_COUNT;
  return page % 2 === 0 ? page : page - 1;
}

function nextAnchor(anchor: number): number | null {
  if (anchor >= PAGE_COUNT) return null;
  if (anchor === 1) return 2;
  if (anchor === 10) return 12;
  return anchor + 2;
}

function prevAnchor(anchor: number): number | null {
  if (anchor <= 1) return null;
  if (anchor === 2) return 1;
  if (anchor === 12) return 10;
  return anchor - 2;
}

/** Pages sitting under and on the turning sheet. Null is an empty side. */
function surfaces(from: number, direction: Dir): {
  left: number | null;
  right: number | null;
  front: number;
  back: number;
} {
  if (direction === "next") {
    if (from === 1) return { left: null, right: 3, front: 1, back: 2 };
    if (from === 10) return { left: 10, right: null, front: 11, back: 12 };
    return { left: from, right: from + 3, front: from + 1, back: from + 2 };
  }
  if (from === 12) return { left: 10, right: null, front: 11, back: 12 };
  if (from === 2) return { left: null, right: 3, front: 1, back: 2 };
  return { left: from - 2, right: from + 1, front: from - 1, back: from };
}

function shiftFor(anchor: number): number {
  if (anchor === 1) return -0.5;
  if (anchor === PAGE_COUNT) return 0.5;
  return 0;
}

function progressFromNext(x: number, width: number): number {
  const c = clamp((2 * x) / width - 1, -1, 1);
  return Math.acos(c) / Math.PI;
}

function progressFromPrev(x: number, width: number): number {
  const c = clamp(1 - (2 * x) / width, -1, 1);
  return Math.acos(c) / Math.PI;
}

const pageImages = new Map<number, HTMLImageElement>();

function imageFor(n: number): HTMLImageElement {
  let img = pageImages.get(n);
  if (!img) {
    img = document.createElement("img");
    img.draggable = false;
    img.alt = "";
    img.src = pageSrc(n);
    pageImages.set(n, img);
  }
  return img;
}

export function mount(app: HTMLElement): void {
  const stage = must<HTMLElement>("#stage", app);
  const scaler = must<HTMLElement>("#scaler", app);
  const scene = must<HTMLElement>("#scene", app);
  const book = must<HTMLElement>("#book", app);
  const shadow = must<HTMLElement>(".book-shadow", book);
  const leftPage = must<HTMLElement>(".page.left", book);
  const rightPage = must<HTMLElement>(".page.right", book);
  const leaf = must<HTMLElement>(".leaf", book);
  const frontFace = must<HTMLElement>(".face.front", leaf);
  const backFace = must<HTMLElement>(".face.back", leaf);
  const gutter = must<HTMLElement>(".gutter", book);
  const leftShade = must<HTMLElement>(".shade", leftPage);
  const rightShade = must<HTMLElement>(".shade", rightPage);
  const frontShade = must<HTMLElement>(".shade", frontFace);
  const backShade = must<HTMLElement>(".shade", backFace);
  const indicator = must<HTMLElement>("#indicator", app);
  const zoomLabel = must<HTMLElement>("#zoom-label", app);
  const btnPrev = must<HTMLButtonElement>("#btn-prev", app);
  const btnNext = must<HTMLButtonElement>("#btn-next", app);
  const btnZoomIn = must<HTMLButtonElement>("#btn-zoom-in", app);
  const btnZoomOut = must<HTMLButtonElement>("#btn-zoom-out", app);
  const btnFull = must<HTMLButtonElement>("#btn-fullscreen", app);
  const btnContents = must<HTMLButtonElement>("#btn-contents", app);
  const btnPages = must<HTMLButtonElement>("#btn-pages", app);
  const backdrop = must<HTMLElement>("#backdrop", app);
  const drawerContents = must<HTMLElement>("#drawer-contents", app);
  const drawerPages = must<HTMLElement>("#drawer-pages", app);
  const tocList = must<HTMLElement>("#toc-list", app);
  const thumbGrid = must<HTMLElement>("#thumb-grid", app);

  let mode: Mode = window.matchMedia(NARROW).matches ? "mobile" : "desktop";
  let page = initialPage(mode);
  let pageW = 400;
  let pageH = 400 * PAGE_ASPECT;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let flip: Flip | null = null;
  let raf = 0;
  let returnFocus: HTMLElement | null = null;

  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { dist: number; zoom: number } | null = null;
  let gesture: {
    kind: "flip" | "pan" | "swipe" | "ignore";
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    direction: Dir | null;
    moved: boolean;
  } | null = null;

  buildToc();
  buildThumbs();
  bindChrome();
  layout();
  new ResizeObserver(() => layout()).observe(stage);
  window.addEventListener("resize", layout);
  document.addEventListener("fullscreenchange", syncFullscreen);
  void warmImages();

  function initialPage(current: Mode): number {
    const match = location.hash.match(/p=(\d+)/);
    const requested = match ? clamp(Number(match[1]), 1, PAGE_COUNT) : 1;
    return current === "desktop" ? anchorOf(requested) : requested;
  }

  function visiblePages(): number[] {
    if (mode === "mobile") return [page];
    const anchor = anchorOf(page);
    if (anchor === 1) return [1];
    if (anchor === PAGE_COUNT) return [PAGE_COUNT];
    return [anchor, anchor + 1];
  }

  async function warmImages(): Promise<void> {
    const pending: Promise<void>[] = [];
    for (let n = 1; n <= PAGE_COUNT; n += 1) {
      const img = imageFor(n);
      pending.push(img.decode().then(
        () => undefined,
        () => undefined,
      ));
    }
    await Promise.all(pending);
    paint();
    app.classList.add("is-ready");
    app.setAttribute("aria-busy", "false");
  }

  function buildToc(): void {
    for (const section of SECTIONS) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "toc-item";
      button.dataset.toc = String(section.page);
      const num = document.createElement("span");
      num.className = "toc-num";
      num.textContent = String(section.page).padStart(2, "0");
      const text = document.createElement("span");
      text.className = "toc-text";
      const title = document.createElement("span");
      title.className = "toc-title";
      title.textContent = section.title;
      const dek = document.createElement("span");
      dek.className = "toc-dek";
      dek.textContent = section.dek;
      text.append(title, dek);
      button.append(num, text);
      button.addEventListener("click", () => {
        go(section.page, false);
        closeDrawers();
      });
      item.append(button);
      tocList.append(item);
    }
  }

  function buildThumbs(): void {
    for (const section of SECTIONS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "thumb";
      button.dataset.toc = String(section.page);
      button.setAttribute("aria-label", `Page ${section.page}, ${section.title}`);
      const img = document.createElement("img");
      img.src = thumbSrc(section.page);
      img.alt = "";
      img.draggable = false;
      const caption = document.createElement("span");
      caption.className = "thumb-caption";
      caption.textContent = `${String(section.page).padStart(2, "0")}  ${section.title}`;
      button.append(img, caption);
      button.addEventListener("click", () => {
        go(section.page, false);
        closeDrawers();
      });
      thumbGrid.append(button);
    }
  }

  function bindChrome(): void {
    btnPrev.addEventListener("click", () => requestPrev());
    btnNext.addEventListener("click", () => requestNext());
    btnZoomIn.addEventListener("click", () => stepZoom(1));
    btnZoomOut.addEventListener("click", () => stepZoom(-1));
    btnFull.addEventListener("click", () => void toggleFullscreen());
    btnContents.addEventListener("click", () => toggleDrawer("contents"));
    btnPages.addEventListener("click", () => toggleDrawer("pages"));
    backdrop.addEventListener("click", () => closeDrawers());
    for (const button of app.querySelectorAll<HTMLButtonElement>("[data-close]")) {
      button.addEventListener("click", () => closeDrawers());
    }

    window.addEventListener("keydown", onKey);
    stage.addEventListener("pointerdown", onPointerDown);
    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerup", onPointerUp);
    stage.addEventListener("pointercancel", onPointerUp);
    stage.addEventListener("dblclick", onDoubleClick);
    book.addEventListener("contextmenu", (event) => event.preventDefault());
  }

  function onKey(event: KeyboardEvent): void {
    const meta = event.metaKey || event.ctrlKey;
    if (meta && (event.key === "+" || event.key === "=")) {
      event.preventDefault();
      stepZoom(1);
      return;
    }
    if (meta && event.key === "-") {
      event.preventDefault();
      stepZoom(-1);
      return;
    }
    if (meta && event.key === "0") {
      event.preventDefault();
      setZoom(1);
      return;
    }
    if (meta || event.altKey) return;

    if (event.key === "Escape") {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      closeDrawers();
      return;
    }
    if (event.key === "ArrowRight" || event.key === "PageDown") {
      event.preventDefault();
      requestNext();
    } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
      event.preventDefault();
      requestPrev();
    } else if (event.key === "Home") {
      event.preventDefault();
      go(1, false);
    } else if (event.key === "End") {
      event.preventDefault();
      go(PAGE_COUNT, false);
    } else if (event.key === "+" || event.key === "=") {
      stepZoom(1);
    } else if (event.key === "-" || event.key === "_") {
      stepZoom(-1);
    } else if (event.key === "f" || event.key === "F") {
      void toggleFullscreen();
    }
  }

  function layout(): void {
    const nextMode: Mode = window.matchMedia(NARROW).matches ? "mobile" : "desktop";
    const rect = stage.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;
    const padX = nextMode === "mobile" ? 18 : 56;
    const padY = nextMode === "mobile" ? 16 : 40;
    const availW = Math.max(80, rect.width - padX * 2);
    const availH = Math.max(80, rect.height - padY * 2);
    let nextW: number;
    let nextH: number;
    if (nextMode === "mobile") {
      nextW = Math.min(availW, availH / PAGE_ASPECT);
      nextH = nextW * PAGE_ASPECT;
    } else {
      nextH = availH;
      nextW = nextH / PAGE_ASPECT;
      if (nextW * 2 > availW) {
        nextW = availW / 2;
        nextH = nextW * PAGE_ASPECT;
      }
    }
    const changed =
      !book.style.width ||
      nextMode !== mode ||
      Math.abs(nextW - pageW) > 0.5 ||
      Math.abs(nextH - pageH) > 0.5;
    if (!changed) return;
    if (nextMode !== mode) {
      if (flip) finishFlip(flip.progress >= 0.5);
      if (nextMode === "desktop") page = anchorOf(page);
      mode = nextMode;
    }
    pageW = nextW;
    pageH = nextH;
    clampPan();
    applyZoom();
    paint();
    updateChrome();
  }

  function requestNext(): void {
    if (mode === "mobile") go(page + 1, true);
    else {
      const next = nextAnchor(anchorOf(page));
      if (next != null) go(next, true);
    }
  }

  function requestPrev(): void {
    if (mode === "mobile") go(page - 1, true);
    else {
      const prev = prevAnchor(anchorOf(page));
      if (prev != null) go(prev, true);
    }
  }

  function go(target: number, animate: boolean): void {
    target = clamp(Math.round(target), 1, PAGE_COUNT);
    if (flip) return;
    if (mode === "desktop") {
      const dest = anchorOf(target);
      const from = anchorOf(page);
      if (dest === from) return;
      const direction: Dir = dest > from ? "next" : "prev";
      const natural = direction === "next" ? nextAnchor(from) : prevAnchor(from);
      if (!animate || natural !== dest || reducedMotion()) {
        page = dest;
        paint();
        updateChrome();
        return;
      }
      startFlip(direction, from, dest);
      return;
    }
    if (target === page) return;
    if (!animate || Math.abs(target - page) !== 1 || reducedMotion()) {
      page = target;
      paint();
      updateChrome();
      return;
    }
    startFlip(target > page ? "next" : "prev", page, target);
  }

  function reducedMotion(): boolean {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function startFlip(direction: Dir, from: number, to: number): void {
    flip = {
      direction,
      from,
      to,
      progress: 0,
      curl: 0,
      curlStart: 0,
      dragging: false,
      animating: true,
      animFrom: 0,
      animTo: 1,
      animStart: performance.now(),
      animDur: mode === "mobile" ? 460 : 760,
      velocity: 0,
      lastProgress: 0,
      lastT: performance.now(),
    };
    paint();
    schedule();
  }

  function schedule(): void {
    if (!raf) raf = requestAnimationFrame(tick);
  }

  function tick(now: number): void {
    raf = 0;
    if (!flip || !flip.animating) return;
    const t = flip.animDur <= 0 ? 1 : clamp((now - flip.animStart) / flip.animDur, 0, 1);
    const eased = easeInOutCubic(t);
    flip.progress = flip.animFrom + (flip.animTo - flip.animFrom) * eased;
    flip.curl = flip.curlStart * (1 - eased);
    if (t < 1) {
      paint();
      schedule();
      return;
    }
    finishFlip(flip.animTo >= 1);
  }

  function finishFlip(commit: boolean): void {
    if (!flip) return;
    const dest = commit ? flip.to : flip.from;
    flip = null;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    page = mode === "desktop" ? anchorOf(dest) : dest;
    paint();
    updateChrome();
  }

  function paint(): void {
    if (flip && mode === "desktop") paintDesktopFlip();
    else if (flip && mode === "mobile") paintMobileFlip();
    else paintIdle();
  }

  function paintIdle(): void {
    clearMotion();
    leaf.classList.remove("is-live");
    scene.style.left = "0px";
    scene.style.transform = "none";
    book.dataset.mode = mode;
    book.dataset.animating = "false";
    gutter.classList.toggle("is-on", mode === "desktop" && page > 1 && page < PAGE_COUNT);
    if (mode === "mobile") {
      sizeBook(pageW, pageH);
      place(rightPage, "full");
      place(leftPage, "full");
      setSlot(rightPage, page);
      setSlot(leftPage, null);
      shadow.style.left = "0%";
      shadow.style.width = "100%";
      book.dataset.spread = String(page);
      return;
    }
    const anchor = anchorOf(page);
    if (anchor === 1 || anchor === PAGE_COUNT) {
      sizeBook(pageW, pageH);
      const slot = anchor === 1 ? rightPage : leftPage;
      const other = anchor === 1 ? leftPage : rightPage;
      place(slot, "full");
      place(other, "full");
      setSlot(slot, anchor);
      setSlot(other, null);
      shadow.style.left = "0%";
      shadow.style.width = "100%";
      book.dataset.spread = String(anchor);
      return;
    }
    sizeBook(pageW * 2, pageH);
    place(leftPage, "left");
    place(rightPage, "right");
    setSlot(leftPage, anchor);
    setSlot(rightPage, anchor + 1);
    shadow.style.left = "0%";
    shadow.style.width = "100%";
    book.dataset.spread = `${anchor},${anchor + 1}`;
  }

  function paintDesktopFlip(): void {
    if (!flip) return;
    const sheet = surfaces(flip.from, flip.direction);
    book.dataset.mode = "desktop";
    book.dataset.animating = "true";
    gutter.classList.remove("is-on");
    sizeBook(pageW * 2, pageH);
    place(leftPage, "left");
    place(rightPage, "right");
    setSlot(leftPage, sheet.left);
    setSlot(rightPage, sheet.right);
    setSlot(frontFace, sheet.front);
    setSlot(backFace, sheet.back);
    leaf.classList.add("is-live");
    const angle = flip.direction === "next" ? -180 * flip.progress : -180 * (1 - flip.progress);
    leaf.style.transform = `rotateZ(${flip.curl}deg) rotateY(${angle}deg)`;
    const shift = shiftFor(flip.from) + (shiftFor(flip.to) - shiftFor(flip.from)) * flip.progress;
    scene.style.left = `${shift * pageW}px`;
    const fold = Math.sin(Math.abs(angle) * (Math.PI / 180));
    const onLeft = angle < -90;
    frontShade.style.opacity = String(0.05 + fold * 0.5);
    backShade.style.opacity = String(0.05 + fold * 0.38);
    leftShade.style.opacity = String(onLeft ? fold * 0.45 : fold * 0.08);
    rightShade.style.opacity = String(onLeft ? fold * 0.08 : fold * 0.4);
    const fromSingle = flip.from === 1 || flip.from === PAGE_COUNT;
    const toSingle = flip.to === 1 || flip.to === PAGE_COUNT;
    const width = 100 - (fromSingle ? 50 : 0) * (1 - flip.progress) - (toSingle ? 50 : 0) * flip.progress;
    const left =
      (flip.from === 1 ? 50 : 0) * (1 - flip.progress) + (flip.to === 1 ? 50 : 0) * flip.progress;
    shadow.style.left = `${left}%`;
    shadow.style.width = `${Math.max(50, width)}%`;
  }

  function paintMobileFlip(): void {
    if (!flip) return;
    book.dataset.mode = "mobile";
    book.dataset.animating = "true";
    gutter.classList.remove("is-on");
    leaf.classList.remove("is-live");
    scene.style.left = "0px";
    scene.style.transform = "none";
    sizeBook(pageW, pageH);
    place(leftPage, "full");
    place(rightPage, "full");
    setSlot(leftPage, flip.to);
    setSlot(rightPage, flip.from);
    leftPage.style.zIndex = "1";
    rightPage.style.zIndex = "3";
    const sign = flip.direction === "next" ? -1 : 1;
    rightPage.style.transformOrigin = flip.direction === "next" ? "left center" : "right center";
    rightPage.style.transform = `translateX(${sign * flip.progress * pageW}px) rotateY(${sign * flip.progress * 20}deg)`;
    leftPage.style.transform = `scale(${1 - flip.progress * 0.015})`;
    rightShade.style.opacity = String(flip.progress * 0.18);
    shadow.style.left = "0%";
    shadow.style.width = "100%";
  }

  function clearMotion(): void {
    leaf.style.transform = "none";
    leftPage.style.transform = "none";
    rightPage.style.transform = "none";
    leftPage.style.zIndex = "";
    rightPage.style.zIndex = "";
    rightPage.style.transformOrigin = "";
    leftShade.style.opacity = "0";
    rightShade.style.opacity = "0";
    frontShade.style.opacity = "0";
    backShade.style.opacity = "0";
  }

  function sizeBook(width: number, height: number): void {
    book.style.width = `${width}px`;
    book.style.height = `${height}px`;
  }

  function place(slot: HTMLElement, where: "left" | "right" | "full"): void {
    if (where === "full") {
      slot.style.left = "0";
      slot.style.width = "100%";
    } else if (where === "left") {
      slot.style.left = "0";
      slot.style.width = "50%";
    } else {
      slot.style.left = "50%";
      slot.style.width = "50%";
    }
  }

  function setSlot(slot: HTMLElement, n: number | null): void {
    const clip = slot.querySelector(".clip");
    if (!(clip instanceof HTMLElement)) return;
    if (n == null) {
      slot.classList.add("is-empty");
      slot.removeAttribute("data-page");
      clip.querySelector("img")?.remove();
      return;
    }
    const img = imageFor(n);
    img.alt = slot.classList.contains("face") ? "" : `Page ${n} of ${PAGE_COUNT}`;
    if (img.parentElement !== clip) clip.insertBefore(img, clip.firstChild);
    slot.classList.remove("is-empty");
    slot.dataset.page = String(n);
  }

  function updateChrome(): void {
    const pages = visiblePages();
    indicator.textContent =
      pages.length === 2 ? `Pages ${pages[0]}–${pages[1]} of ${PAGE_COUNT}` : `Page ${pages[0]} of ${PAGE_COUNT}`;
    const atStart = pages[0] <= 1;
    const atEnd = pages[pages.length - 1] >= PAGE_COUNT;
    btnPrev.disabled = atStart;
    btnNext.disabled = atEnd;
    btnZoomOut.disabled = zoom <= 1.001;
    btnZoomIn.disabled = zoom >= 2.499;
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    const visible = new Set(pages);
    for (const button of app.querySelectorAll<HTMLElement>("[data-toc]")) {
      button.classList.toggle("is-current", visible.has(Number(button.dataset.toc)));
    }
    const hashPage = pages[0];
    const nextHash = `#p=${hashPage}`;
    if (location.hash !== nextHash) history.replaceState(null, "", nextHash);
  }

  function stepZoom(dir: 1 | -1): void {
    if (dir > 0) {
      const next = ZOOM_STEPS.find((step) => step > zoom + 0.01);
      setZoom(next ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]);
    } else {
      const prev = [...ZOOM_STEPS].reverse().find((step) => step < zoom - 0.01);
      setZoom(prev ?? 1);
    }
  }

  function setZoom(next: number): void {
    zoom = clamp(next, 1, 2.5);
    if (zoom === 1) {
      panX = 0;
      panY = 0;
    }
    clampPan();
    applyZoom();
    updateChrome();
  }

  function clampPan(): void {
    const rect = stage.getBoundingClientRect();
    const spread = mode === "desktop" && page > 1 && page < PAGE_COUNT;
    const bookWidth = (spread ? pageW * 2 : pageW) * zoom;
    const bookHeight = pageH * zoom;
    const maxX = Math.max(0, (bookWidth - rect.width) / 2 + 28);
    const maxY = Math.max(0, (bookHeight - rect.height) / 2 + 28);
    panX = clamp(panX, -maxX, maxX);
    panY = clamp(panY, -maxY, maxY);
  }

  function applyZoom(): void {
    if (zoom === 1 && panX === 0 && panY === 0) scaler.style.transform = "none";
    else scaler.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
  }

  function toggleDrawer(which: "contents" | "pages"): void {
    const drawer = which === "contents" ? drawerContents : drawerPages;
    const other = which === "contents" ? drawerPages : drawerContents;
    if (!drawer.hidden) {
      closeDrawers();
      return;
    }
    other.hidden = true;
    drawer.hidden = false;
    backdrop.hidden = false;
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    btnContents.setAttribute("aria-expanded", String(which === "contents"));
    btnPages.setAttribute("aria-expanded", String(which === "pages"));
    drawer.querySelector<HTMLElement>(".drawer-close")?.focus();
    drawer.querySelector(".is-current")?.scrollIntoView({ block: "nearest" });
  }

  function closeDrawers(): void {
    drawerContents.hidden = true;
    drawerPages.hidden = true;
    backdrop.hidden = true;
    btnContents.setAttribute("aria-expanded", "false");
    btnPages.setAttribute("aria-expanded", "false");
    returnFocus?.focus();
    returnFocus = null;
  }

  async function toggleFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await app.requestFullscreen();
    } catch {
      /* Fullscreen can be blocked without a user gesture or in a headless browser. */
    }
    syncFullscreen();
  }

  function syncFullscreen(): void {
    const active = document.fullscreenElement === app;
    btnFull.classList.toggle("is-full", active);
    btnFull.setAttribute("aria-label", active ? "Exit full screen" : "Enter full screen");
  }

  function hotZone(clientX: number, clientY: number): Dir | null {
    if (mode !== "desktop" || flip || zoom > 1) return null;
    const rect = book.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    const x = (clientX - rect.left) / rect.width;
    const y = (clientY - rect.top) / rect.height;
    if (x < 0 || y < 0 || x > 1 || y > 1) return null;
    const anchor = anchorOf(page);
    if (anchor === 1) {
      if (x > 0.76 || (x > 0.58 && (y < 0.2 || y > 0.8))) return "next";
      return null;
    }
    if (anchor === PAGE_COUNT) {
      if (x < 0.24 || (x < 0.42 && (y < 0.2 || y > 0.8))) return "prev";
      return null;
    }
    if (x > 0.88 || (x > 0.7 && (y < 0.18 || y > 0.82))) return "next";
    if (x < 0.12 || (x < 0.3 && (y < 0.18 || y > 0.82))) return "prev";
    return null;
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || flip?.animating) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom };
      gesture = null;
      if (flip?.dragging) finishFlip(false);
      return;
    }
    if (drawerOpen()) return;
    if (zoom > 1) {
      gesture = {
        kind: "pan",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        direction: null,
        moved: false,
      };
      stage.setPointerCapture(event.pointerId);
      return;
    }
    if (mode === "mobile") {
      gesture = {
        kind: "swipe",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        direction: null,
        moved: false,
      };
      stage.setPointerCapture(event.pointerId);
      return;
    }
    const zone = hotZone(event.clientX, event.clientY);
    if (!zone) return;
    const from = anchorOf(page);
    const to = zone === "next" ? nextAnchor(from) : prevAnchor(from);
    if (to == null) return;
    flip = {
      direction: zone,
      from,
      to,
      progress: 0,
      curl: 0,
      curlStart: 0,
      dragging: true,
      animating: false,
      animFrom: 0,
      animTo: 1,
      animStart: 0,
      animDur: 700,
      velocity: 0,
      lastProgress: 0,
      lastT: performance.now(),
    };
    gesture = {
      kind: "flip",
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      direction: zone,
      moved: false,
    };
    stage.setPointerCapture(event.pointerId);
    paint();
  }

  function onPointerMove(event: PointerEvent): void {
    const known = pointers.get(event.pointerId);
    if (known) {
      known.x = event.clientX;
      known.y = event.clientY;
    }
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.dist > 0) setZoom(pinch.zoom * (dist / pinch.dist));
      return;
    }
    if (!gesture || gesture.pointerId !== event.pointerId) {
      if (!flip && mode === "desktop" && zoom === 1) {
        book.style.cursor = hotZone(event.clientX, event.clientY) ? "grab" : "";
      }
      return;
    }
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (Math.hypot(dx, dy) > 6) gesture.moved = true;

    if (gesture.kind === "pan") {
      panX += event.clientX - gesture.lastX;
      panY += event.clientY - gesture.lastY;
      gesture.lastX = event.clientX;
      gesture.lastY = event.clientY;
      clampPan();
      applyZoom();
      book.style.cursor = "grabbing";
      return;
    }

    if (gesture.kind === "swipe") {
      if (!gesture.direction) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (Math.abs(dy) > Math.abs(dx)) {
          gesture.kind = "ignore";
          return;
        }
        const direction: Dir = dx < 0 ? "next" : "prev";
        const to = direction === "next" ? page + 1 : page - 1;
        if (to < 1 || to > PAGE_COUNT) return;
        gesture.direction = direction;
        flip = {
          direction,
          from: page,
          to,
          progress: 0,
          curl: 0,
          curlStart: 0,
          dragging: true,
          animating: false,
          animFrom: 0,
          animTo: 1,
          animStart: 0,
          animDur: 420,
          velocity: 0,
          lastProgress: 0,
          lastT: performance.now(),
        };
      }
      if (!flip) return;
      const width = Math.max(pageW, 1);
      const raw = flip.direction === "next" ? -dx / width : dx / width;
      noteProgress(clamp(raw, 0, 1));
      paint();
      return;
    }

    if (!flip) return;
    const rect = book.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const nextProgress =
      flip.direction === "next" ? progressFromNext(x, rect.width) : progressFromPrev(x, rect.width);
    noteProgress(clamp(nextProgress, 0, 1));
    const yNorm = (event.clientY - rect.top) / Math.max(rect.height, 1) - 0.5;
    flip.curl = clamp(yNorm * 16 * Math.sin(flip.progress * Math.PI), -10, 10);
    book.style.cursor = "grabbing";
    paint();
  }

  function noteProgress(progress: number): void {
    if (!flip) return;
    const now = performance.now();
    const dt = now - flip.lastT;
    if (dt > 0) {
      const instant = (progress - flip.lastProgress) / dt;
      flip.velocity = flip.velocity * 0.55 + instant * 0.45;
    }
    flip.lastProgress = flip.progress;
    flip.lastT = now;
    flip.progress = progress;
  }

  function onPointerUp(event: PointerEvent): void {
    pointers.delete(event.pointerId);
    if (pinch && pointers.size < 2) pinch = null;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const current = gesture;
    gesture = null;
    book.style.cursor = "";
    if (current.kind === "pan" || current.kind === "ignore") return;

    if (current.kind === "swipe") {
      if (!current.moved || !current.direction) {
        if (flip?.dragging) finishFlip(false);
        const rect = book.getBoundingClientRect();
        const x = (event.clientX - rect.left) / Math.max(rect.width, 1);
        if (!current.moved && x < 0.3) requestPrev();
        else if (!current.moved && x > 0.7) requestNext();
        return;
      }
      if (!flip) return;
      releaseDrag();
      return;
    }

    if (!flip) return;
    if (!current.moved) {
      releaseTo(1);
      return;
    }
    releaseDrag();
  }

  function releaseDrag(): void {
    if (!flip) return;
    const flung = flip.velocity > 0.0011;
    const farEnough = flip.progress > 0.28 && flip.velocity > -0.0004;
    releaseTo(flung || farEnough ? 1 : 0);
  }

  function releaseTo(target: 0 | 1): void {
    if (!flip) return;
    flip.dragging = false;
    flip.animating = true;
    flip.animFrom = flip.progress;
    flip.animTo = target;
    flip.curlStart = flip.curl;
    flip.animStart = performance.now();
    const distance = Math.abs(target - flip.progress);
    flip.animDur = Math.max(200, Math.min(760, 260 + distance * 640));
    if (reducedMotion()) flip.animDur = 0;
    schedule();
  }

  function onDoubleClick(event: MouseEvent): void {
    if (event.target instanceof Element && event.target.closest("a, button")) return;
    if (zoom > 1) {
      setZoom(1);
      return;
    }
    setZoom(1.75);
    const rect = stage.getBoundingClientRect();
    panX = -(event.clientX - (rect.left + rect.width / 2)) * 0.75;
    panY = -(event.clientY - (rect.top + rect.height / 2)) * 0.75;
    clampPan();
    applyZoom();
  }

  function drawerOpen(): boolean {
    return !drawerContents.hidden || !drawerPages.hidden;
  }
}
