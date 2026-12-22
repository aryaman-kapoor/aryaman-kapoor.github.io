// Draws a flat garment in any colour, used wherever an item has no photo yet.
// garment(type, color, pattern) returns an SVG string. Colours are checked, everything else is fixed text.
(() => {
  const LONG = 'M42 22 30 28 10 100 25 105 36 66 36 126 84 126 84 66 95 105 110 100 90 28 78 22Q60 38 42 22Z';
  const SHORT = 'M42 22 28 28 10 58 27 68 36 57 36 124 84 124 84 57 93 68 110 58 92 28 78 22Q60 38 42 22Z';
  const COAT = 'M42 18 29 25 12 104 27 108 35 66 31 138 89 138 85 66 93 108 108 104 91 25 78 18Q60 32 42 18Z';
  const VEST = 'M42 22 33 28 37 60 34 126 86 126 83 60 87 28 78 22Q60 38 42 22Z';
  const PANTS = 'M38 14H82L91 134H67L60 54 53 134H29Z';
  const SHORTS = 'M37 30H83L93 96H64L60 66 56 96H27Z';
  const SNEAK = 'M12 86Q14 66 22 64L40 74Q56 88 84 90 102 92 104 104L104 108H12Z';
  const l = (d, w = 1.6) => `<path d="${d}" fill="none" stroke="#000" stroke-opacity=".28" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const sole = '<path d="M10 106H106V112Q106 115 102 115H14Q10 115 10 111Z" fill="#fff" stroke="#000" stroke-opacity=".25"/>';
  const T = {
    tee: [SHORT, l('M42 22Q60 44 78 22')],
    tank: [VEST, l('M42 22Q60 48 78 22')],
    polo: [SHORT, l('M42 22 54 38 60 30 66 38 78 22M60 30V54') + '<circle cx="60" cy="44" r="1.6" fill-opacity=".4"/>'],
    longsleeve: [LONG, l('M42 22Q60 44 78 22M12 94 27 99M108 94 93 99')],
    shirt: [LONG, l('M42 22 52 40 60 30 68 40 78 22M60 30V126M68 60H78V72H68Z') + [46, 62, 78, 94, 110].map(y => `<circle cx="60" cy="${y}" r="1.7" fill-opacity=".45"/>`).join('')],
    sweater: [LONG, l('M42 22Q60 46 78 22M46 23Q60 40 74 23M36 118H84M12 93 28 98M108 93 92 98') + l('M42 118V126M50 118V126M58 118V126M66 118V126M74 118V126', 1)],
    hoodie: [LONG, '<path d="M40 24Q60 2 80 24 74 44 60 46 46 44 40 24Z" fill-opacity=".2"/>' + l('M40 24Q60 2 80 24 74 44 60 46 46 44 40 24ZM54 44V62M66 44V60M46 104 50 84H70L74 104ZM36 118H84')],
    jacket: [LONG, l('M42 22 50 34 60 28 70 34 78 22M60 28V126M42 84 50 96M78 84 70 96M36 118H84') + '<path d="M57 32h6v6h-6z" fill-opacity=".4"/>'],
    puffer: [LONG, l('M36 50Q60 56 84 50M36 68Q60 74 84 68M36 86Q60 92 84 86M36 104Q60 110 84 104M60 26V126M24 56 35 60M18 78 31 82M96 56 85 60M102 78 89 82', 2)],
    rain: [COAT, '<path d="M40 20Q60 0 80 20 74 38 60 40 46 38 40 20Z" fill-opacity=".18"/>' + l('M40 20Q60 0 80 20 74 38 60 40 46 38 40 20ZM60 40V138M38 96H52M68 96H82')],
    coat: [COAT, l('M42 18 50 52 60 62 70 52 78 18M60 62V138M38 98H51M69 98H82') + [74, 92, 110].map(y => `<circle cx="66" cy="${y}" r="2.2" fill-opacity=".5"/>`).join('')],
    blazer: [LONG, l('M42 22 46 52 60 80 74 52 78 22M60 80V126M40 92H52M68 92H80M70 54H79') + '<circle cx="64" cy="88" r="2.1" fill-opacity=".5"/>'],
    vest: [VEST, l('M36 54Q60 60 84 54M37 72Q60 78 83 72M36 90Q60 96 84 90M35 108Q60 114 85 108M60 30V126', 2)],
    jeans: [PANTS, l('M38 24H82M60 24V54M40 28Q44 38 52 38M80 28Q76 38 68 38') + '<circle cx="60" cy="19" r="1.8" fill-opacity=".5"/>'],
    pants: [PANTS, l('M38 22H82M60 22V54M46 24 41 128M74 24 79 128')],
    sweats: [PANTS, l('M38 22H82M60 22V54M56 22 54 36M64 22 66 34M30 126H54M66 126H90')],
    shorts: [SHORTS, l('M37 40H83M60 40V66M54 40 52 52M66 40 68 52')],
    skirt: ['M40 26H80L96 116H24Z', l('M40 34H80M52 34 44 116M68 34 76 116')],
    dress: ['M46 16 40 20 44 58 26 132H94L76 58 80 20 74 16Q60 34 46 16Z', l('M44 58H76')],
    sneakers: [SNEAK, sole + l('M34 71 28 84M42 76 37 88M50 81 46 92M88 91 84 105')],
    boots: ['M20 38H56V72Q60 82 82 86 100 90 102 106V110H18Z', '<path d="M16 108H104V116H64V112H52V116H16Z" fill="#2b2320"/>' + l('M20 46H56M52 58 40 60M54 68 42 72M60 76 50 84')],
    dressshoes: ['M12 80Q18 68 26 70L44 80Q64 88 90 92 106 96 106 108H12Z', '<path d="M10 107H108V112H34V116H10Z" fill="#1d1715"/>' + l('M46 81 40 94M54 84 48 97M76 89Q70 98 74 107')],
    sandals: ['M12 98Q14 90 30 92 62 100 92 96 106 96 106 104 104 112 60 112H20Q12 112 12 98Z', l('M34 92Q44 62 62 70 80 78 84 96', 9)],
    beanie: ['M24 94Q22 40 60 38 98 40 96 94Z', '<path d="M20 86H100V106Q60 112 20 106Z" fill-opacity=".18"/>' + l('M20 86H100V106Q60 112 20 106ZM36 88V106M50 88V108M64 88V108M78 88V107') + '<circle cx="60" cy="34" r="8" fill-opacity=".3"/>'],
    cap: ['M22 84Q22 46 58 46 90 46 92 80 112 84 114 94 90 90 22 90Z', l('M58 46Q50 64 50 88M92 80Q60 76 22 84') + '<circle cx="58" cy="45" r="3" fill-opacity=".4"/>'],
    scarf: ['M34 26Q60 12 86 26 92 42 74 50L80 128H60L56 58Q30 52 34 26Z', l('M38 30Q60 44 84 30M61 116H79M62 122H80M64 128V134M70 128V134M76 128V134')],
    gloves: ['M30 118 28 74 20 58Q26 48 34 62L36 34Q42 26 46 34L48 28Q54 22 58 30L60 34Q68 30 68 42L66 118Z', l('M46 34 47 60M58 32 57 60M29 100H66')],
    belt: ['M12 62H108V80H12Z', '<path d="M12 56H36V86H12Z" fill="none" stroke="#d6b25e" stroke-width="5"/>' + [62, 74, 86].map(x => `<circle cx="${x}" cy="71" r="2" fill-opacity=".5"/>`).join('')],
    bag: ['M26 52Q26 42 36 42H84Q94 42 94 52V118Q94 128 84 128H36Q26 128 26 118Z', l('M44 42Q44 20 60 20 76 20 76 42M36 84H84V116H36ZM36 94H84', 2)],
  };
  let n = 0;
  window.garment = (type, color, pattern) => {
    const [d, extra] = T[type] || T.tee;
    const c = /^#[0-9a-f]{6}$/i.test(color) ? color : '#8a8f98';
    const id = 'g' + (++n);
    const pat = {
      striped: `<pattern id="${id}p" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M0 2h10" stroke="#fff" stroke-opacity=".7" stroke-width="3"/></pattern>`,
      plaid: `<pattern id="${id}p" width="16" height="16" patternUnits="userSpaceOnUse"><path d="M0 4h16M4 0v16" stroke="#000" stroke-opacity=".3" stroke-width="4"/><path d="M0 12h16M12 0v16" stroke="#fff" stroke-opacity=".5" stroke-width="1.4"/></pattern>`,
      graphic: `<pattern id="${id}p" width="120" height="140" patternUnits="userSpaceOnUse"><circle cx="60" cy="72" r="13" fill="#fff" fill-opacity=".8"/><path d="M48 92h24" stroke="#fff" stroke-opacity=".8" stroke-width="4"/></pattern>`,
    }[pattern] || '';
    return `<svg viewBox="0 0 120 140" aria-hidden="true"><defs><clipPath id="${id}"><path d="${d}"/></clipPath>${pat}</defs>`
      + `<path d="${d}" fill="${c}"/>${pat ? `<path d="${d}" fill="url(#${id}p)"/>` : ''}`
      + `<g clip-path="url(#${id})"><path d="M76 0h44v140H84Q70 70 76 0Z" fill="#000" fill-opacity=".1"/></g>`
      + `${extra}<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".4" stroke-width="3"/><path d="${d}" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
  };
  window.garmentTypes = Object.keys(T);
})();
