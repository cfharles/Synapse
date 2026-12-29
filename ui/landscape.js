// A small, deterministic panorama. Draw at the actual header width so the sun,
// flock and tree silhouettes keep their proportions even on narrow screens.
export function landscape(canvas, dark) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const pixel = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = width * pixel;
  canvas.height = height * pixel;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.scale(pixel, pixel);
  let seed = 16491;
  const rand = () => (seed = Math.imul(48271, seed) >>> 0) / 4294967296;
  const mobile = width < 660;
  const sx = width * (mobile ? .85 : .739);
  const sy = mobile ? 65 : 86;
  const r = mobile ? 21 : 29;
  const wash = (stops, gradient = ctx.createLinearGradient(0, 0, 0, height)) => {
    stops.forEach(([at, color]) => gradient.addColorStop(at, color));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  };
  wash(dark ? [[0, "#192343"], [.44, "#605181"], [1, "#22263c"]] :
    [[0, "#b9d6fc"], [.29, "#e1ecfd"], [.44, "#ffe8d9"], [1, "#c2d8fa"]]);
  wash([[0, dark ? "#b894d877" : "#ffdec8"], [1, "#ffe4c000"]],
    ctx.createRadialGradient(sx, sy + 65, 0, sx, sy + 65, 260));
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, 2 * Math.PI);
  ctx.fillStyle = dark ? "#fff3dd" : "#fffcdf";
  ctx.shadowBlur = 32;
  ctx.shadowColor = "#fff2c8";
  ctx.fill();
  ctx.shadowBlur = 0;

  // Narrow, uneven bands of high cloud catch the morning light.
  for (let i = 0; i < 36; i++) {
    const x = width * rand(), y = 16 + rand() * 110;
    ctx.fillStyle = dark ? "#ddb4d308" : "#ffffff21";
    ctx.beginPath();
    for (let j = 0; j < 20; j++) {
      ctx.ellipse(x + j * 7, y + rand() * 2 - j * .12, rand() * 40, rand() * 1.8 + .5, 0, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  function ridge(stops, color, roughness, trees = 0) {
    const variation = Array.from({ length: 1024 }, () => rand() - .5);
    function noise(t) {
      const i = Math.floor(t);
      const f = t - i;
      return variation[i % variation.length] * (1 - f) + variation[(i + 1) % variation.length] * f;
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, height);
    let at = 0;
    for (let x = 0; x <= width; x += .5) {
      const u = x / width * 100;
      while (u > stops[at + 1][0]) at++;
      const [x0, y0] = stops[at], [x1, y1] = stops[at + 1];
      let y = y0 + (y1 - y0) * (u - x0) / (x1 - x0);
      for (let n = 1; n <= 64; n *= 2) y += roughness * noise(x * n / 60) / Math.pow(n, .58);
      if (trees && rand() < .18) {
        const h = (rand() ** 3 + .24) * trees;
        for (let j = 0; j < 4; j++) {
          ctx.lineTo(x - h * .16 * (1 - j / 5), y - j * h / 5);
          ctx.lineTo(x, y - (j + 2) * h / 5);
          ctx.lineTo(x + h * .16 * (1 - j / 5), y - j * h / 5);
        }
      }
      ctx.lineTo(x, y);
    }
    ctx.lineTo(width, height);
    ctx.fill();
  }
  const colors = dark ? ["#5d6395", "#464e83", "#373e71", "#283258", "#1d2540"] :
    ["#c2d1ed", "#a9c2e8", "#86a9de", "#628ecb", "#3968ac"];
  ridge([[0,98],[20,104],[42,140],[51,125],[55,107],[59,117],[63,93],[66,106],[69,103],[74,124],[83,90],[85,94],[93,49],[100,83]], colors[0], 11);
  ridge([[0,83],[12,121],[32,143],[54,144],[62,119],[69,132],[76,115],[80,118],[88,92],[94,86],[100,65]], colors[1], 13);
  ridge([[0,95],[18,147],[32,151],[54,125],[58,130],[73,162],[79,132],[84,133],[94,97],[98,90],[100,92]], colors[2], 9, 3);
  ridge([[0,116],[25,189],[49,153],[65,193],[74,169],[91,126],[96,134],[100,115]], colors[3], 8, 6);
  ridge([[0,165],[35,235],[60,242],[78,201],[91,172],[100,136]], colors[4], 13, 14);

  // The left bank dissolves into sky behind the heading.
  const mist = dark ? "#181d30" : "#eff5ff";
  wash([[0, mist + "ed"], [.38, mist + "ce"], [.7, mist + "00"]], ctx.createLinearGradient(0, 0, width, 0));
  if (!mobile) {
    ctx.fillStyle = dark ? "#e4d3e2" : "#455b7a";
    for (const [x, y, s, tilt] of [[-142,-32,.72,.26],[-118,-42,.93,-.2],[-100,-24,.64,.15],[-76,-36,.47,-.15],[-154,-16,.46,0]]) {
      ctx.save();
      ctx.translate(sx + x, sy + y);
      ctx.scale(s, s);
      ctx.rotate(tilt);
      ctx.beginPath();
      ctx.moveTo(-8,-3);
      ctx.quadraticCurveTo(-3,-3,0,0);
      ctx.quadraticCurveTo(3,-3,8,-2);
      ctx.quadraticCurveTo(3,-2,0,2.4);
      ctx.quadraticCurveTo(-3,-2,-8,-3);
      ctx.fill();
      ctx.restore();
    }
  }
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < image.data.length; i += 4) {
    const grain = (rand() - .5) * 13;
    for (let channel = 0; channel < 3; channel++) image.data[i + channel] += grain;
  }
  ctx.putImageData(image, 0, 0);
}
