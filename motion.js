(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const size = 24;
  const sprites = {
    relay: {
      name: 'Relay',
      eyes: [[6, 10], [14, 10]],
      layers: [
        ['#322166', [3, 7, 18, 13], [1, 9, 22, 8], [5, 5, 14, 15], [5, 19, 4, 3], [15, 19, 4, 3], [5, 3, 2, 5], [17, 3, 2, 5]],
        ['#6843bf', [4, 8, 16, 11], [2, 10, 20, 6], [6, 6, 12, 4], [6, 20, 2, 1], [16, 20, 2, 1]],
        ['#8964e8', [4, 8, 15, 8], [6, 7, 12, 2], [4, 16, 16, 2]],
        ['#c8aaff', [5, 8, 13, 1], [4, 9, 1, 5], [5, 3, 2, 2], [17, 3, 2, 2]],
        ['#b99afa', [2, 11, 2, 3], [20, 11, 2, 3]],
        ['#e0ccff', [1, 11, 1, 2], [22, 11, 1, 2]],
        ['#502f99', [6, 9, 4, 6], [14, 9, 4, 6], [10, 16, 4, 1]],
        ['#8df6d4', [8, 17, 1, 1], [11, 17, 2, 1], [15, 17, 1, 1]],
      ],
      duration: 580,
      tap: [[0, 0, 0, 1, 1], [.14, 0, 2, 1.12, .83], [.36, 0, -12, .96, 1.09], [.56, 0, 0, 1.05, .92], [.73, 0, -5, 1, 1.04]],
    },
    spark: {
      name: 'Spark',
      eyes: [[7, 11], [14, 11]],
      layers: [
        ['#9c472e', [11, 2, 3, 3], [10, 5, 5, 4], [8, 8, 9, 4], [6, 10, 13, 10], [4, 12, 17, 6], [7, 19, 11, 2], [8, 21, 3, 1], [14, 21, 3, 1]],
        ['#ef8950', [11, 4, 3, 4], [9, 8, 7, 4], [7, 10, 11, 9], [5, 13, 15, 4], [8, 19, 9, 1]],
        ['#ffc063', [11, 5, 2, 5], [9, 9, 6, 9], [7, 11, 10, 6], [6, 14, 13, 2]],
        ['#ffe097', [11, 6, 1, 4], [10, 10, 4, 1], [7, 10, 2, 1], [6, 13, 1, 2]],
        ['#d96843', [6, 15, 2, 2], [17, 15, 2, 2], [10, 18, 5, 1]],
        ['#fff5cf', [3, 8, 1, 3], [2, 9, 3, 1], [21, 9, 1, 2], [20, 9, 3, 1]],
        ['#9c472e', [11, 16, 3, 1], [12, 17, 1, 1]],
      ],
      duration: 620,
      tap: [[0, 0, 0, 1, 1], [.16, 0, -4, 1.13, 1.13, -18], [.51, 0, -8, .91, .91, 172], [.81, 0, 0, 1.07, .91, 361], [1, 0, 0, 1, 1, 360]],
    },
    carrier: {
      name: 'Carrier',
      eyes: [[10, 11], [16, 11]],
      layers: [
        ['#154954', [1, 10, 8, 9], [3, 7, 6, 4], [7, 8, 14, 12], [8, 6, 11, 4], [20, 10, 3, 8], [6, 18, 15, 3], [7, 20, 4, 2], [16, 20, 4, 2], [15, 3, 2, 5], [16, 2, 4, 2]],
        ['#288c8f', [2, 11, 7, 7], [4, 8, 6, 3], [8, 9, 12, 11], [9, 7, 9, 4], [20, 11, 2, 6], [8, 20, 2, 1], [17, 20, 2, 1]],
        ['#67dfbd', [8, 10, 12, 8], [9, 8, 9, 2], [20, 12, 1, 5], [15, 4, 2, 3], [17, 2, 3, 2]],
        ['#bdffe6', [10, 8, 7, 1], [8, 10, 1, 4], [17, 2, 2, 1]],
        ['#41bdad', [3, 12, 4, 4], [5, 10, 2, 2], [8, 17, 12, 2]],
        ['#195e67', [3, 13, 2, 2], [6, 16, 1, 1], [13, 16, 3, 1]],
        ['#e3e087', [2, 16, 2, 1], [5, 12, 2, 1], [20, 15, 1, 2]],
      ],
      duration: 610,
      tap: [[0, 0, 0, 1, 1], [.18, -5, 0, 1.11, .9, -9], [.46, 11, -3, .94, 1.05, 9], [.67, -6, -1, 1.08, .94, -7], [.84, 3, 0, 1, 1, 4]],
    },
  };
  const visible = new WeakSet();
  const seen = new WeakSet();
  const effects = new Set();
  const bitmaps = new Map();
  const tapFlash = new WeakMap();

  function play(node, frames, timing) {
    const effect = node.animate?.(frames, timing);
    if (!effect) return;
    effects.add(effect);
    effect.finished.then(() => effects.delete(effect), () => effects.delete(effect));
  }

  const pets = [...document.querySelectorAll('canvas[data-pet]')];
  function getBitmap(name) {
    if (!bitmaps.has(name)) {
      const bitmap = document.createElement('canvas');
      bitmap.width = bitmap.height = size;
      const context = bitmap.getContext('2d');
      for (const [color, ...rectangles] of sprites[name].layers) {
        context.fillStyle = color;
        for (const rectangle of rectangles) context.fillRect(...rectangle);
      }
      bitmaps.set(name, bitmap);
    }
    return bitmaps.get(name);
  }

  function drawPet(pet, x = 0, y = 0) {
    const surface = pet.getContext('2d');
    const name = pet.dataset.pet;
    if (!surface || !sprites[name]) return;
    surface.clearRect(0, 0, size, size);
    surface.drawImage(getBitmap(name), 0, 0);
    for (const [left, top] of sprites[name].eyes) {
      surface.fillStyle = '#fff8ed';
      surface.fillRect(left, top, 3, 4);
      surface.fillStyle = '#261d3b';
      surface.fillRect(left + 1 + x, top + 1 + y, 1, 2);
    }
  }

  const crowdStops = new Set();
  for (const pet of pets) {
    const sprite = sprites[pet.dataset.pet];
    if (!sprite) continue;
    pet.width = pet.height = size;
    drawPet(pet);
    const crowd = pet.closest('[data-tap-crowd]');
    if (!pet.hasAttribute('data-tap-pet') && !crowd) continue;
    const button = document.createElement('button');
    button.className = 'pet-button';
    button.type = 'button';
    button.setAttribute('aria-label', `Play with ${sprite.name}`);
    if (crowd) {
      if (crowdStops.has(sprite.name)) button.tabIndex = -1;
      crowdStops.add(sprite.name);
    }
    pet.replaceWith(button);
    pet.setAttribute('aria-hidden', 'true');
    button.append(pet);
    button.addEventListener('click', () => {
      if (reduced.matches) {
        clearTimeout(tapFlash.get(button));
        button.classList.add('pet-reacting');
        tapFlash.set(button, setTimeout(() => button.classList.remove('pet-reacting'), 200));
        return;
      }
      pet.getAnimations().forEach((animation) => animation.cancel());
      const frames = sprite.tap.map(([offset, x, y, sx, sy, tilt = 0]) => ({
        offset,
        transform: `translate(${x}px, ${y}px) scale(${sx}, ${sy}) rotate(${tilt}deg)`,
      }));
      if (frames.at(-1).offset < 1) frames.push({ offset: 1, transform: 'none' });
      play(pet, frames, { duration: sprite.duration, easing: 'cubic-bezier(.24,.72,.32,1)' });
    });
  }
  window.LandingScenes.followPointer(pets, (pet) => visible.has(pet), drawPet);

  function greet(pet) {
    if (reduced.matches || document.hidden || !visible.has(pet)) return;
    if (pet.getAnimations().length) return;
    play(pet, [
      { transform: 'none' },
      { transform: 'translateY(-8px) rotate(-7deg)', offset: .36 },
      { transform: 'translateY(0) rotate(3deg)', offset: .76 },
      { transform: 'none' },
    ], { duration: 535, easing: 'ease-out' });
  }

  if ('IntersectionObserver' in window) {
    const observePets = new IntersectionObserver((entries) => {
      entries.forEach(({ target, isIntersecting }) => {
        if (!isIntersecting) {
          visible.delete(target);
          target.getAnimations().forEach((animation) => animation.cancel());
          return;
        }
        visible.add(target);
        if (seen.has(target) || reduced.matches) return;
        seen.add(target);
        setTimeout(() => greet(target), 540 + 130 * (pets.indexOf(target) % 3));
      });
    }, { threshold: .45 });
    pets.forEach((pet) => observePets.observe(pet));

    const reveal = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        reveal.unobserve(target);
        if (reduced.matches) continue;
        play(target, [{ opacity: .62, transform: 'translateY(17px)' }, { opacity: 1, transform: 'none' }], {
          duration: target.closest('.hero') ? 420 : 550,
          easing: 'cubic-bezier(.2,.75,.24,1)',
        });
      }
    }, { threshold: .14 });
    document.querySelectorAll('[data-rise]').forEach((node) => reveal.observe(node));
  }

  const headline = document.querySelector('.headline-pet');
  headline?.closest('h1')?.addEventListener('pointerenter', (event) => {
    if (finePointer.matches && event.pointerType !== 'touch') greet(headline);
  });
  reduced.addEventListener('change', () => {
    if (reduced.matches) effects.forEach((effect) => effect.cancel());
  });
})();
