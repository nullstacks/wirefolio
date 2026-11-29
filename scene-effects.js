(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(hover: hover) and (pointer: fine)');

  for (const crowd of document.querySelectorAll('[data-pet-crowd]')) {
    const species = crowd.dataset.petCrowd.trim().split(/\s+/).filter(Boolean);
    const scene = crowd.closest('[data-pet-scene]');
    species.forEach((name, index) => {
      const float = document.createElement('span');
      float.className = 'scene-floater';
      float.style.setProperty('--x', `${6 + index * 88 / Math.max(1, species.length - 1)}%`);
      float.style.setProperty('--y', `${[24, 60, 40, 79, 29, 67, 48, 85, 37, 73, 54, 28][index % 12]}%`);
      float.style.setProperty('--size', `${[32, 43, 35, 48][index % 4]}px`);
      float.style.setProperty('--period', `${[3.8, 5.2, 4.5, 6.1][index % 4]}s`);
      float.style.setProperty('--offset', `${-(index % 5) * .63}s`);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 16;
      canvas.dataset.pet = name;
      float.append(canvas);
      crowd.append(float);
    });
    if (scene && 'IntersectionObserver' in window) {
      const observer = new IntersectionObserver(([entry]) => {
        scene.toggleAttribute('data-scene-visible', entry.isIntersecting);
      });
      observer.observe(scene);
    }
  }

  function paintEyes(context, eyes, x, y, closed = false) {
    for (const [left, top] of eyes) {
      context.fillStyle = closed ? '#32283e' : '#fff8ed';
      context.fillRect(left, closed ? top + 1 : top, 2, closed ? 1 : 3);
      if (closed) continue;
      context.fillStyle = '#32283e';
      context.fillRect(left + (x > 0 ? 1 : 0), top + 1 + y, 1, 1);
    }
  }

  function followPointer(pets, isVisible, paint) {
    let pointer;
    let frame;
    const last = new WeakMap();
    const direction = (distance, tolerance) => Math.abs(distance) > tolerance ? Math.sign(distance) : 0;

    function update() {
      frame = undefined;
      for (const pet of pets) {
        let x = 0;
        let y = 0;
        if (pointer && isVisible(pet)) {
          const rect = pet.getBoundingClientRect();
          x = direction(pointer.x - rect.left - rect.width / 2, 8);
          y = direction(pointer.y - rect.top - rect.height / 2, 8);
        }
        const previous = last.get(pet);
        if (previous?.x === x && previous?.y === y) continue;
        last.set(pet, { x, y });
        paint(pet, x, y);
      }
    }

    function queue() {
      if (frame === undefined) frame = requestAnimationFrame(update);
    }
    function reset() {
      if (!pointer) return;
      pointer = undefined;
      queue();
    }
    document.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse' || reduced.matches || !fine.matches || document.hidden) return;
      pointer = { x: event.clientX, y: event.clientY };
      queue();
    }, { passive: true });
    addEventListener('scroll', () => { if (pointer) queue(); }, { passive: true });
    document.documentElement.addEventListener('pointerleave', reset);
    document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
    addEventListener('blur', reset);
    reduced.addEventListener('change', reset);
    fine.addEventListener('change', reset);
  }

  for (const canvas of document.querySelectorAll('[data-cta-trail]')) {
    const scene = canvas.closest('[data-pet-scene]');
    const action = scene?.querySelector('[data-trail-target]');
    const context = canvas.getContext('2d');
    if (!action || !context) continue;

    let frame;
    let pointer;
    function draw() {
      frame = undefined;
      if (!pointer) return;
      const { left, top, width, height } = canvas.getBoundingClientRect();
      const startX = pointer.x - left;
      const startY = pointer.y - top;
      if (!width || !height || startX < 0 || startY < 0 || startX > width || startY > height) {
        hide();
        return;
      }
      const button = action.getBoundingClientRect();
      const centerX = button.left - left + button.width / 2;
      const centerY = button.top - top + button.height / 2;
      const pointerX = startX - centerX;
      const pointerY = startY - centerY;
      const edge = Math.max(Math.abs(pointerX) / (button.width / 2 + 6), Math.abs(pointerY) / (button.height / 2 + 6));
      if (edge <= 1) {
        canvas.classList.remove('trail-visible');
        return;
      }
      const endX = centerX + pointerX / edge;
      const endY = centerY + pointerY / edge;
      const dx = endX - startX;
      const dy = endY - startY;
      const length = Math.hypot(dx, dy);
      if (length < 18) {
        canvas.classList.remove('trail-visible');
        return;
      }
      const ratio = Math.min(devicePixelRatio || 1, 2);
      const pixelWidth = Math.round(width * ratio);
      const pixelHeight = Math.round(height * ratio);
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.strokeStyle = '#fff8ee';
      context.lineWidth = 1.75;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      const bend = Math.min(length * .25, 75);
      const controlX = startX + dx * .69;
      const controlY = startY + dy * .69;
      context.setLineDash([6, 6]);
      context.beginPath();
      context.moveTo(startX, startY);
      context.bezierCurveTo(startX + dx * .22, startY + dy * .22 + bend, controlX, controlY, endX, endY);
      context.stroke();
      context.setLineDash([]);
      const angle = Math.atan2(endY - controlY, endX - controlX);
      const spread = Math.PI / 6;
      context.beginPath();
      context.moveTo(endX - 11 * Math.cos(angle - spread), endY - 11 * Math.sin(angle - spread));
      context.lineTo(endX, endY);
      context.lineTo(endX - 11 * Math.cos(angle + spread), endY - 11 * Math.sin(angle + spread));
      context.stroke();
      canvas.classList.add('trail-visible');
    }
    function queue() {
      if (frame === undefined) frame = requestAnimationFrame(draw);
    }
    scene.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse' || reduced.matches || !fine.matches) return;
      pointer = { x: event.clientX, y: event.clientY };
      queue();
    }, { passive: true });
    function hide() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      pointer = undefined;
      canvas.classList.remove('trail-visible');
    }
    addEventListener('scroll', () => { if (pointer) queue(); }, { passive: true });
    scene.addEventListener('pointerleave', hide);
    addEventListener('blur', hide);
    reduced.addEventListener('change', hide);
    fine.addEventListener('change', hide);
  }

  for (const sticker of document.querySelectorAll('[data-art-sticker]')) {
    let drag;
    let returnMotion;
    sticker.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.pointerType !== 'mouse' || reduced.matches || !fine.matches) return;
      returnMotion?.cancel();
      sticker.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });
    sticker.addEventListener('pointermove', (event) => {
      if (drag?.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      sticker.style.transform = `translate(${dx}px, ${dy}px) rotate(${Math.max(-16, Math.min(16, dx / 12))}deg) scale(1.1)`;
    });
    function release() {
      if (!drag) return;
      drag = undefined;
      const start = sticker.style.transform;
      sticker.style.removeProperty('transform');
      if (start && !reduced.matches) {
        returnMotion = sticker.animate?.([{ transform: start }, { transform: getComputedStyle(sticker).transform }], {
          duration: 600, easing: 'cubic-bezier(.25,1.45,.45,1)',
        });
      }
    }
    sticker.addEventListener('lostpointercapture', release);
    reduced.addEventListener('change', () => {
      if (!reduced.matches) return;
      if (drag && sticker.hasPointerCapture(drag.id)) sticker.releasePointerCapture(drag.id);
      returnMotion?.cancel();
      release();
    });
  }

  window.LandingScenes = { followPointer, paintEyes };
})();
