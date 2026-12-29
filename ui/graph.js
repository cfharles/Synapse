import { icon } from "./icons.js";

const styles = `
.syn-map {
  --wire: #c3d1e6;
  --dot: #b6c4df55;
  --thought: #4888ed;
  --hub: #7063de;
  --note: #24a994;
  --reference: #94a3b8;
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: inherit;
  background: radial-gradient(circle, var(--dot) .85px, transparent 1px) center / 19px 19px;
  user-select: none;
  -webkit-user-select: none;
}
[data-theme=dark] .syn-map {
  --wire: #475979;
  --dot: #adbbdf26;
  --thought: #77abff;
  --hub: #a499ff;
  --note: #53d9be;
  --reference: #92a4bc;
}
.syn-map > svg { width: 100%; height: 100%; display: block; overflow: hidden; }
.syn-map:not(.mini) > svg { cursor: grab; touch-action: none; }
.syn-map.dragging > svg, .syn-map.dragging g { cursor: grabbing; }
.syn-map path.wires { stroke: var(--wire); }
.syn-map path.highlight { stroke: var(--blue); stroke-width: 1.8; }
.syn-map g { cursor: pointer; outline: 0; }
.syn-map g, .syn-map .wires { transition: opacity .16s; }
.syn-map .faint { opacity: .23; }
.syn-map .bead { stroke: var(--paper); stroke-width: 1.6; }
.syn-map .halo { opacity: .13; }
.syn-map .hot .halo { opacity: .28; }
.syn-map .hot { opacity: 1; }
.syn-map g:focus-visible .halo { stroke-width: 2; stroke: var(--blue); fill: none; opacity: 1; }
.syn-map text {
  fill: var(--ink);
  stroke: var(--paper);
  paint-order: stroke;
  stroke-linejoin: round;
  stroke-width: 4;
  font-size: 12.5px;
  font-weight: 500;
}
.syn-map .hub text { font-weight: 650; }
.syn-map .reference text { fill: var(--muted); }
.syn-map.mini text { font-size: 11px; }
.syn-map .hot text { fill: var(--blue); }
.syn-map .tools-map {
  position: absolute;
  bottom: 14px;
  right: 14px;
  display: flex;
  padding: 3px;
  gap: 1px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--paper);
  box-shadow: 0 2px 6px #18254109;
}
.syn-map .tools-map button {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  border-radius: 8px;
}
.syn-map .tools-map button:hover { color: var(--blue); background: var(--line); }
.syn-map .tools-map button:disabled { opacity: .4; cursor: default; }
.syn-map .map-empty { display: grid; place-items: center; height: 100%; text-align: center; padding: 0 20px; font-size: 13px; color: var(--muted); }
`;

const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const angle = Math.PI * (3 - Math.sqrt(5));

// Start each cluster near its most connected note. Short-range repulsion uses
// neighboring grid cells so a big vault doesn't need all pairs at every step.
// This layout is deterministic and settles once, without an idle animation.
function arrange(nodes, links, aspect) {
  const ratio = Math.sqrt(aspect);
  nodes.forEach((v, i) => {
    const parent = [...v.adj].find(n => n.placed);
    const radius = parent ? 84 : 46 * Math.sqrt(i + 1);
    v.x = (parent?.x || 0) + Math.cos(i * angle) * radius * ratio;
    v.y = (parent?.y || 0) + Math.sin(i * angle) * radius / ratio;
    v.placed = true;
  });
  const steps = nodes.length > 200 ? 65 : 115;
  for (let step = 0; step < steps; step++) {
    const grid = new Map();
    for (const v of nodes) {
      v.fx = -v.x * .009 / aspect;
      v.fy = -v.y * .009 * aspect;
      v.clearance = 165;
      const col = Math.floor(v.x / 165);
      const row = Math.floor(v.y / 165);
      for (let y = row - 1; y <= row + 1; y++) {
        for (let x = col - 1; x <= col + 1; x++) {
          const bucket = grid.get(y * 65536 + x);
          if (!bucket) continue;
          for (const other of bucket) {
            const dx = v.x - other.x, dy = v.y - other.y;
            const d = Math.sqrt(dx * dx + dy * dy) || .01;
            if (d >= 165) continue;
            if (step === steps - 1) {
              v.clearance = Math.min(v.clearance, d);
              other.clearance = Math.min(other.clearance, d);
            }
            const f = ((165 - d) * .027 + Math.max(0, 68 - d) * .3) / d;
            v.fx += dx * f; other.fx -= dx * f;
            v.fy += dy * f; other.fy -= dy * f;
          }
        }
      }
      const key = row * 65536 + col;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(v);
    }
    for (const [a, b] of links) {
      const dx = a.x - b.x, dy = a.y - b.y;
      const d = Math.sqrt(dx * dx + dy * dy) || .01;
      const f = (d - 72) * .13 / d;
      a.fx -= dx * f; b.fx += dx * f;
      a.fy -= dy * f; b.fy += dy * f;
    }
    const limit = 18 * (1 - step / steps);
    for (const v of nodes) {
      const m = 1 / Math.sqrt(1 + .35 * v.adj.size);
      v.x += clamp(v.fx * m, -limit, limit);
      v.y += clamp(v.fy * m, -limit, limit);
    }
  }
  const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y);
  const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
  for (const v of nodes) {
    v.x -= midX; v.y -= midY;
  }
  return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

function svg(tag, parent, attrs = {}) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  parent.append(element);
  return element;
}

function overlaps(a, b) {
  return Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h;
}

export function drawGraph(element, graph, open, compact = false) {
  const host = document.createElement("div");
  host.className = compact ? "syn-map mini" : "syn-map";
  const style = document.createElement("style");
  style.textContent = styles;
  host.append(style);
  element.replaceChildren(host);
  if (!graph.nodes.length) {
    const empty = document.createElement("div");
    empty.className = "map-empty";
    empty.textContent = "Capture a thought to start your graph.";
    host.append(empty);
    return () => host.remove();
  }
  let nodes = graph.nodes.map(n => ({ ...n, adj: new Set() }));
  const byId = new Map(nodes.map(n => [n.id, n]));
  let links = [];
  for (const { source, target } of graph.edges) {
    const a = byId.get(source), b = byId.get(target);
    if (!a || !b || a === b || a.adj.has(b)) continue;
    a.adj.add(b); b.adj.add(a);
    links.push([a, b]);
  }
  const weight = n => n.adj.size + (n.type === "hub" ? 2 : 0);
  nodes.sort((a, b) => weight(b) - weight(a));
  // Today shows a small, connected sample. Keep the entire vault in the full view.
  if (compact && nodes.length > 24) {
    const sample = new Set(nodes.slice(0, 4));
    for (const v of nodes) {
      sample.add(v);
      for (const neighbor of [...v.adj].slice(0, 5)) sample.add(neighbor);
      if (sample.size >= 24) break;
    }
    nodes = nodes.filter(v => sample.has(v)).slice(0, 24);
    const kept = new Set(nodes);
    links = links.filter(([a, b]) => kept.has(a) && kept.has(b));
    for (const v of nodes) v.adj = new Set([...v.adj].filter(n => kept.has(n)));
  }
  const map = svg("svg", host, { role: "group", "aria-label": "Knowledge graph. Use arrow keys to explore and Enter to open." });
  const wires = svg("path", map, { class: "wires", fill: "none", "stroke-width": compact ? 1.25 : 1.5 });
  const highlighted = svg("path", map, { class: "highlight", fill: "none" });
  let width, height, area, scale = 1, dx = 0, dy = 0, active, selected = nodes[0], frame;
  let down, moved = false;
  const pointers = new Map();
  const buttons = [];
  const stop = new AbortController();
  const listen = (target, event, fn, options) => target.addEventListener(event, fn, { ...options, signal: stop.signal });

  for (const v of nodes) {
    const group = v.group = svg("g", map, {
      class: v.type, role: "button", tabindex: v === selected ? 0 : -1,
      "aria-label": `${v.title}, ${v.type}`, fill: `var(--${v.type})`,
    });
    svg("title", group).textContent = v.title;
    v.hit = svg("circle", group, { fill: "transparent" });
    v.halo = svg("circle", group, { class: "halo" });
    v.bead = svg("circle", group, { class: "bead" });
    v.label = svg("text", group, { "text-anchor": "middle", "dominant-baseline": "central" });
    const chars = Array.from(v.title);
    const max = compact ? 18 : 30;
    v.label.textContent = chars.length > max ? chars.slice(0, max - 1).join("").trimEnd() + "…" : v.title;
    listen(group, "pointerenter", () => { if (!down) emphasize(v); });
    listen(group, "pointerleave", () => { if (active === v) emphasize(null); });
    listen(group, "focus", () => {
      selected.group.setAttribute("tabindex", "-1");
      selected = v;
      group.setAttribute("tabindex", "0");
      emphasize(v);
    });
    listen(group, "blur", () => emphasize(null));
    listen(group, "click", e => {
      if (!moved || e.detail === 0) open(v.id);
    });
    listen(group, "keydown", e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open(v.id);
      } else if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        const step = ["ArrowUp", "ArrowLeft"].includes(e.key) ? -1 : 1;
        const next = nodes[(nodes.indexOf(v) + nodes.length + step) % nodes.length];
        if (next.px < 30 || next.py < 30 || next.px > width - 30 || next.py > height - 60) {
          dx += width / 2 - next.px; dy += height / 2 - next.py;
        }
        next.group.focus({ preventScroll: true });
      }
    });
  }

  function emphasize(node) {
    if (node === active) return;
    active = node;
    wires.classList.toggle("faint", !!node);
    for (const v of nodes) {
      v.group.classList.toggle("hot", node === v);
      v.group.classList.toggle("faint", !!node && v !== node && !node.adj.has(v));
    }
    requestDraw();
  }

  function requestDraw() {
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function paint() {
    frame = null;
    if (!width || !height) return;
    const inset = compact ? 24 : Math.min(width * .16, 95);
    let sx = (width - inset * 2) / Math.max(1, area.width);
    let sy = (height - (compact ? 46 : 124)) / Math.max(1, area.height);
    const fit = Math.min(sx, sy, compact ? 1.32 : 3.2);
    sx = Math.min(sx, fit * 1.55);
    sy = Math.min(sy, fit * 1.45);
    const density = clamp(Math.sqrt(width * height / nodes.length / 12400) * Math.sqrt(scale), .22, 1);
    const reserved = compact ? [] : [{ x: width - 72, y: height - 33, w: 70, h: 31 }];
    for (const v of nodes) {
      v.px = width / 2 + dx + v.x * sx * scale;
      v.py = height / 2 + dy + v.y * sy * scale - (compact ? 0 : 10);
      const radius = (6 + Math.min(5, Math.sqrt(v.adj.size) * 1.45) + (v.type === "hub" ? 3 : 0)) * density;
      const room = v.clearance * Math.min(sx, sy) * scale / 2;
      v.r = Math.min(radius, Math.max(1.25, room - 1));
      v.group.setAttribute("transform", `translate(${v.px} ${v.py})`);
      v.hit.setAttribute("r", Math.min(Math.max(2, room), Math.max(v.r + 2, 14 * density)));
      v.bead.setAttribute("r", v.r);
      v.bead.style.strokeWidth = Math.max(.65, 1.6 * density);
      v.halo.setAttribute("r", v.r * 1.58);
      reserved.push({ x: v.px, y: v.py, w: v.r + 3, h: v.r + 3 });
    }
    const line = ([a, b]) => `M${a.px} ${a.py} L${b.px} ${b.py}`;
    wires.setAttribute("d", links.map(line).join(" "));
    highlighted.setAttribute("d", active ? links.filter(edge => edge.includes(active)).map(line).join(" ") : "");
    // Place labels around the most connected notes first. At denser zoom levels
    // hidden labels become visible on hover, on focus, or as the user zooms in.
    let count = 0;
    for (const v of active ? [active, ...nodes.filter(n => n !== active)] : nodes) {
      const w = v.labelWidth / 2 + 4, h = compact ? 9 : 11;
      const y = v.r + h + 5, x = v.r + w + 5;
      let position;
      if ((!compact || count < 3) && v.px > 0 && v.px < width && v.py > 0 && v.py < height) {
        const choices = [[0, y], [0, -y], [x, 0], [-x, 0]];
        if (v === active && v.offset) choices.unshift(v.offset);
        for (const [mx, my] of choices) {
          const box = { x: clamp(v.px + mx, w + 3, width - w - 3), y: v.py + my, w, h };
          if (box.y < h + 2 || box.y > height - h - 2 || reserved.some(r => overlaps(r, box))) continue;
          position = box;
          break;
        }
      }
      if (!position && active === v) {
        position = { x: clamp(v.px, w + 3, width - w - 3), y: v.py < height / 2 ? v.py + y : v.py - y, w, h };
      }
      v.label.style.display = position ? "" : "none";
      v.offset = position && [position.x - v.px, position.y - v.py];
      if (!position) continue;
      reserved.push(position);
      v.label.setAttribute("x", position.x - v.px);
      v.label.setAttribute("y", position.y - v.py);
      count++;
    }
    if (buttons.length) {
      buttons[0].disabled = scale <= .5;
      buttons[1].disabled = scale >= 12;
    }
  }

  function reset() {
    scale = 1; dx = dy = 0;
    requestDraw();
  }

  function zoom(factor, x = width / 2, y = height / 2) {
    const next = clamp(scale * factor, .5, 12);
    const k = next / scale;
    dx = (dx - x + width / 2) * k + x - width / 2;
    dy = (dy - y + height / 2 - 10) * k + y - height / 2 + 10;
    scale = next;
    requestDraw();
  }

  if (!compact) {
    const controls = document.createElement("div");
    controls.className = "tools-map";
    host.append(controls);
    for (const [name, title, action] of [
      ["Minus", "Zoom out", () => zoom(1 / 1.35)],
      ["Plus", "Zoom in", () => zoom(1.35)],
      ["Focus", "Fit graph", reset],
    ]) {
      const button = document.createElement("button");
      button.type = "button";
      button.title = title;
      button.setAttribute("aria-label", title);
      button.innerHTML = icon(name, 17);
      listen(button, "click", action);
      controls.append(button);
      buttons.push(button);
    }
    listen(map, "wheel", e => {
      e.preventDefault();
      const bounds = map.getBoundingClientRect();
      zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -100, 100) * .0025),
        e.clientX - bounds.left, e.clientY - bounds.top);
    }, { passive: false });
    function gesture() {
      const [a, b] = pointers.values();
      if (!b) return a;
      const bounds = map.getBoundingClientRect();
      return { x: (a.x + b.x) / 2 - bounds.left, y: (a.y + b.y) / 2 - bounds.top,
        span: Math.hypot(a.x - b.x, a.y - b.y) };
    }
    listen(map, "pointerdown", e => {
      if (e.button !== 0) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      down = gesture();
      moved = pointers.size > 1;
      e.target.setPointerCapture(e.pointerId);
    });
    listen(map, "pointermove", e => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const p = gesture();
      if (!moved && Math.hypot(p.x - down.x, p.y - down.y) < 4) return;
      moved = true;
      emphasize(null);
      host.classList.add("dragging");
      if (p.span && down.span) zoom(p.span / down.span, down.x, down.y);
      dx += p.x - down.x; dy += p.y - down.y;
      down = p;
      requestDraw();
    });
    const finish = e => {
      pointers.delete(e.pointerId);
      down = gesture();
      if (!down) host.classList.remove("dragging");
    };
    listen(map, "pointerup", finish);
    listen(map, "pointercancel", finish);
  }

  function resize() {
    width = host.clientWidth; height = host.clientHeight;
    if (!width || !height) return;
    if (!area) {
      area = arrange(nodes, links, clamp(width / height, .5, 2.5));
      for (const v of nodes) v.labelWidth = v.label.getComputedTextLength();
    }
    reset();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  return () => {
    stop.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    host.remove();
  };
}
