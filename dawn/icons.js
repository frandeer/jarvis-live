const cloud = 'M6 19a4.5 4.5 0 1 1-.4-9A6 6 0 0 1 17 9a5 5 0 0 1 0 10Z';
const paths = {
  mac:'M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M12 18v3M8 21h8',
  pause:'M8 5v14M16 5v14', play:'M6 4v16l13-8Z',
  sync:'M3 11a9 9 0 0 1 15-5l3 3M21 4v5h-5M21 13a9 9 0 0 1-15 5l-3-3M3 20v-5h5',
  pin:'M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 1 1 14 0ZM14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  down:'m6 9 6 6 6-6', up:'m6 15 6-6 6 6',
  star:'m12 2 3.1 6.35 7 .98-5.04 4.96L18.25 21 12 17.77 5.75 21l1.19-6.71L1.9 9.33l7-.98L12 2Z',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Zm-2 5.5 5 5',
  list:'M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13',
  grid:'M3 3h7v7H3Zm11 0h7v7h-7ZM3 14h7v7H3Zm11 0h7v7h-7Z',
  folder:'M3 17V6q0-2 2-2h5l2 3h7q2 0 2 2v8q0 2-2 2H5q-2 0-2-2M9 13h6M12 10v6',
  plus:'M12 5v14M5 12h14', x:'m5 5 14 14M19 5 5 19',
  pencil:'m4 16 13-13q1-1 2 0l2 2q1 1 0 2L8 20l-6 2Z M15 5l4 4',
  more:'M5 12h.25m6.75 0h.25M19 12h.25', check:'m4 12 5 5L20 6',
  import:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5', export:'M12 15V3M7 8l5-5 5 5M4 15v5h16v-5',
  cloud, unknown:cloud, sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  moon:'M10 2a10 10 0 1 0 12 12A9 9 0 0 1 10 2ZM17 3v5m-2.5-2.5h5',
  'cloud-sun':cloud+'M12 4a5 5 0 0 1 9 5M17 0v1m5 1-1 1',
  'cloud-moon':cloud+'M12 4q1-2 4-2a5 5 0 0 0 6 5q0 2-2 3',
  rain:'M5 16a4 4 0 0 1 0-8 6 6 0 0 1 12 0 4 4 0 0 1 2 8M10 14l-2 6m7-5-2 6',
  storm:'M5 16a4 4 0 0 1 0-8 6 6 0 0 1 12 0 4 4 0 0 1 2 8m-6-6-4 6h5l-4 6',
  snow:'M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3', fog:'M4 7h15M2 12h17m-12 5h15',
};
export function icon(node, name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg'), path = document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  for (const [key,value] of Object.entries({d:paths[name] || paths.unknown, fill:'none',stroke:'currentColor',
    'stroke-width':name==='more'?'3.5':'1.75','stroke-linecap':'round','stroke-linejoin':'round'})) path.setAttribute(key,value);
  svg.append(path);
  node.querySelector('svg')?.remove();
  node.prepend(svg);
}
