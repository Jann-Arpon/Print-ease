const scene = document.querySelector('[data-mug-preview]');

if (scene) {
  const fileInput = document.querySelector('#mugFile');
  const status = document.querySelector('[data-mug-preview-status]');
  const rotationInput = document.querySelector('#mugRotation');
  const rotationValue = document.querySelector('#mugRotationValue');
  const scaleInput = document.querySelector('#mugDesignScale');
  const scaleValue = document.querySelector('#mugDesignScaleValue');
  const loadingMessage = scene.querySelector('.mug-preview-loading');
  const textureCanvas = document.createElement('canvas');
  const textureContext = textureCanvas.getContext('2d');
  let designImage = null;
  let designUrl = null;
  let activePointerId = null;
  let dragStartX = 0;
  let dragStartRotation = Number(rotationInput.value);
  let rotation = Number(rotationInput.value);
  let designScale = Number(scaleInput.value);
  let markTextureDirty = () => {};

  textureCanvas.width = 1024;
  textureCanvas.height = 512;

  const showError = (message, error) => {
    console.error(message, error);
    status.textContent = message;
    rotationInput.disabled = true;
    scaleInput.disabled = true;
  };

  const compileShader = (gl, type, source) => {
    const shader = gl.createShader(type);
    if (!shader) {
      throw new Error('Could not allocate a WebGL shader.');
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const error = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(error || 'WebGL shader compilation failed.');
    }
    return shader;
  };

  const makeProgram = gl => {
    const vertexShader = compileShader(gl, gl.VERTEX_SHADER, `
      attribute vec3 aPosition;
      attribute vec3 aNormal;
      attribute vec2 aUv;
      uniform mat4 uProjection;
      uniform mat4 uView;
      uniform float uRotation;
      varying vec3 vNormal;
      varying vec2 vUv;
      void main() {
        float c = cos(uRotation);
        float s = sin(uRotation);
        vec3 rotatedPosition = vec3(
          c * aPosition.x + s * aPosition.z,
          aPosition.y,
          -s * aPosition.x + c * aPosition.z
        );
        vNormal = vec3(c * aNormal.x + s * aNormal.z, aNormal.y, -s * aNormal.x + c * aNormal.z);
        vUv = aUv;
        gl_Position = uProjection * uView * vec4(rotatedPosition, 1.0);
      }
    `);
    const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, `
      precision mediump float;
      uniform sampler2D uTexture;
      uniform float uUseTexture;
      uniform vec3 uColor;
      varying vec3 vNormal;
      varying vec2 vUv;
      void main() {
        vec3 normal = normalize(vNormal);
        vec3 light = normalize(vec3(-0.45, 0.72, 1.0));
        float diffuse = 0.42 + 0.58 * max(dot(normal, light), 0.0);
        float specular = pow(max(dot(reflect(-light, normal), vec3(0.0, 0.0, 1.0)), 0.0), 28.0) * 0.2;
        vec3 base = mix(uColor, texture2D(uTexture, vUv).rgb, uUseTexture);
        gl_FragColor = vec4(base * diffuse + vec3(specular), 1.0);
      }
    `);
    const program = gl.createProgram();
    if (!program) {
      throw new Error('Could not allocate the WebGL rendering program.');
    }
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const error = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(error || 'WebGL program linking failed.');
    }
    return program;
  };

  const makeMugMesh = () => {
    const profile = [
      [0.53, 0.08],
      [0.61, 0.08],
      [0.66, 0.14],
      [0.69, 1.36],
      [0.66, 1.44],
      [0.60, 1.44],
      [0.58, 1.37],
      [0.56, 0.25],
      [0.50, 0.18],
      [0.02, 0.18],
    ];
    const segments = 96;
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];

    profile.forEach(([radius, height], ring) => {
      const previous = profile[Math.max(0, ring - 1)];
      const next = profile[Math.min(profile.length - 1, ring + 1)];
      const dr = next[0] - previous[0];
      const dh = next[1] - previous[1];
      const length = Math.hypot(dr, dh) || 1;
      const radialNormal = dh / length;
      const verticalNormal = -dr / length;
      for (let segment = 0; segment <= segments; segment += 1) {
        const u = segment / segments;
        const angle = (u - 0.5) * Math.PI * 2;
        positions.push(radius * Math.sin(angle), height - 0.74, radius * Math.cos(angle));
        normals.push(radialNormal * Math.sin(angle), verticalNormal, radialNormal * Math.cos(angle));
        uvs.push(u, height / 1.44);
      }
    });

    for (let ring = 0; ring < profile.length - 1; ring += 1) {
      for (let segment = 0; segment < segments; segment += 1) {
        const first = ring * (segments + 1) + segment;
        const second = first + segments + 1;
        indices.push(first, first + 1, second, first + 1, second + 1, second);
      }
    }

    return { positions, normals, uvs, indices };
  };

  const makeHandleMesh = () => {
    const path = [];
    const steps = 40;
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      const inverse = 1 - t;
      const x = (inverse ** 3 * 0.55)
        + (3 * inverse ** 2 * t * 1.42)
        + (3 * inverse * t ** 2 * 1.42)
        + (t ** 3 * 0.55);
      const y = (inverse ** 3 * 1.25)
        + (3 * inverse ** 2 * t * 1.31)
        + (3 * inverse * t ** 2 * 0.36)
        + (t ** 3 * 0.42);
      path.push([x, y]);
    }

    const sides = 14;
    const radius = 0.075;
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    path.forEach(([x, y], ring) => {
      const previous = path[Math.max(0, ring - 1)];
      const next = path[Math.min(path.length - 1, ring + 1)];
      const tangentLength = Math.hypot(next[0] - previous[0], next[1] - previous[1]) || 1;
      const tangentX = (next[0] - previous[0]) / tangentLength;
      const tangentY = (next[1] - previous[1]) / tangentLength;
      const normalX = -tangentY;
      const normalY = tangentX;
      for (let side = 0; side <= sides; side += 1) {
        const angle = (side / sides) * Math.PI * 2;
        const offset = Math.cos(angle) * radius;
        const depth = Math.sin(angle) * radius;
        positions.push(x + normalX * offset, y - 0.74 + normalY * offset, depth);
        const normalLength = Math.hypot(normalX * Math.cos(angle), Math.sin(angle)) || 1;
        normals.push(normalX * Math.cos(angle) / normalLength, normalY * Math.cos(angle) / normalLength, Math.sin(angle) / normalLength);
        uvs.push(side / sides, ring / steps);
      }
    });

    for (let ring = 0; ring < steps; ring += 1) {
      for (let side = 0; side < sides; side += 1) {
        const first = ring * (sides + 1) + side;
        const second = first + sides + 1;
        indices.push(first, first + 1, second, first + 1, second + 1, second);
      }
    }
    return { positions, normals, uvs, indices };
  };

  const createBuffer = (gl, target, values) => {
    const buffer = gl.createBuffer();
    if (!buffer) {
      throw new Error('Could not allocate a WebGL geometry buffer.');
    }
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, new (target === gl.ELEMENT_ARRAY_BUFFER ? Uint16Array : Float32Array)(values), gl.STATIC_DRAW);
    return buffer;
  };

  const perspective = (fieldOfView, aspect, near, far) => {
    const f = 1 / Math.tan(fieldOfView / 2);
    const range = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (near + far) * range, -1,
      0, 0, 2 * near * far * range, 0,
    ]);
  };

  const lookAt = (eye, center, up) => {
    const normalize = vector => {
      const length = Math.hypot(...vector) || 1;
      return vector.map(value => value / length);
    };
    const subtract = (a, b) => a.map((value, index) => value - b[index]);
    const cross = (a, b) => [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
    const zAxis = normalize(subtract(eye, center));
    const xAxis = normalize(cross(up, zAxis));
    const yAxis = cross(zAxis, xAxis);
    return new Float32Array([
      xAxis[0], yAxis[0], zAxis[0], 0,
      xAxis[1], yAxis[1], zAxis[1], 0,
      xAxis[2], yAxis[2], zAxis[2], 0,
      -xAxis.reduce((sum, value, index) => sum + value * eye[index], 0),
      -yAxis.reduce((sum, value, index) => sum + value * eye[index], 0),
      -zAxis.reduce((sum, value, index) => sum + value * eye[index], 0),
      1,
    ]);
  };

  const updateDesignTexture = () => {
    textureContext.fillStyle = '#ffffff';
    textureContext.fillRect(0, 0, textureCanvas.width, textureCanvas.height);
    if (designImage) {
      const fit = Math.min(
        textureCanvas.width * 0.68 / designImage.naturalWidth,
        textureCanvas.height * 0.7 / designImage.naturalHeight,
      );
      const width = designImage.naturalWidth * fit * designScale / 100;
      const height = designImage.naturalHeight * fit * designScale / 100;
      textureContext.drawImage(
        designImage,
        (textureCanvas.width - width) / 2,
        (textureCanvas.height - height) / 2,
        width,
        height,
      );
    }
    markTextureDirty();
  };

  const setRotation = value => {
    rotation = Math.max(0, Math.min(180, Number(value)));
    rotationInput.value = String(Math.round(rotation));
    rotationValue.value = `${Math.round(rotation)}°`;
    rotationValue.textContent = `${Math.round(rotation)}°`;
  };

  try {
    const gl = scene.appendChild(document.createElement('canvas')).getContext('webgl', {
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
    });
    if (!gl || !textureContext) {
      throw new Error('This browser or device does not support WebGL mug previews.');
    }

    const program = makeProgram(gl);
    const positionLocation = gl.getAttribLocation(program, 'aPosition');
    const normalLocation = gl.getAttribLocation(program, 'aNormal');
    const uvLocation = gl.getAttribLocation(program, 'aUv');
    const projectionLocation = gl.getUniformLocation(program, 'uProjection');
    const viewLocation = gl.getUniformLocation(program, 'uView');
    const rotationLocation = gl.getUniformLocation(program, 'uRotation');
    const useTextureLocation = gl.getUniformLocation(program, 'uUseTexture');
    const colorLocation = gl.getUniformLocation(program, 'uColor');
    const samplerLocation = gl.getUniformLocation(program, 'uTexture');
    const texture = gl.createTexture();
    if (!texture) {
      throw new Error('Could not allocate the mug design texture.');
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);

    const createMesh = data => ({
      position: createBuffer(gl, gl.ARRAY_BUFFER, data.positions),
      normal: createBuffer(gl, gl.ARRAY_BUFFER, data.normals),
      uv: createBuffer(gl, gl.ARRAY_BUFFER, data.uvs),
      index: createBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, data.indices),
      count: data.indices.length,
    });
    const mug = createMesh(makeMugMesh());
    const handle = createMesh(makeHandleMesh());
    const view = lookAt([0, 0.2, 4.5], [0, 0, 0], [0, 1, 0]);
    let frameId = 0;
    let textureDirty = true;

    markTextureDirty = () => {
      textureDirty = true;
    };

    const resize = () => {
      const bounds = scene.getBoundingClientRect();
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(bounds.width * pixelRatio));
      const height = Math.max(1, Math.round(bounds.height * pixelRatio));
      if (gl.canvas.width !== width || gl.canvas.height !== height) {
        gl.canvas.width = width;
        gl.canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
    };

    const drawMesh = (mesh, useTexture) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.position);
      gl.enableVertexAttribArray(positionLocation);
      gl.vertexAttribPointer(positionLocation, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normal);
      gl.enableVertexAttribArray(normalLocation);
      gl.vertexAttribPointer(normalLocation, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.uv);
      gl.enableVertexAttribArray(uvLocation);
      gl.vertexAttribPointer(uvLocation, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.index);
      gl.uniform1f(useTextureLocation, useTexture ? 1 : 0);
      gl.uniform3f(colorLocation, 0.96, 0.96, 0.94);
      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
    };

    const render = () => {
      resize();
      if (textureDirty) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, textureCanvas);
        textureDirty = false;
      }
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(program);
      gl.uniformMatrix4fv(projectionLocation, false, perspective(Math.PI / 5.2, gl.canvas.width / gl.canvas.height, 0.1, 100));
      gl.uniformMatrix4fv(viewLocation, false, view);
      gl.uniform1f(rotationLocation, rotation * Math.PI / 180);
      gl.uniform1i(samplerLocation, 0);
      drawMesh(mug, true);
      drawMesh(handle, false);
      frameId = window.requestAnimationFrame(render);
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(scene);
    window.addEventListener('resize', resize);
    updateDesignTexture();
    rotationInput.disabled = false;
    scaleInput.disabled = false;
    loadingMessage?.remove();
    status.textContent = 'Choose a design image to preview it on the mug. Your file stays on this device.';
    render();

    rotationInput.addEventListener('input', () => setRotation(rotationInput.value));
    scaleInput.addEventListener('input', () => {
      designScale = Number(scaleInput.value);
      scaleValue.value = `${designScale}%`;
      scaleValue.textContent = `${designScale}%`;
      updateDesignTexture();
    });

    fileInput.addEventListener('change', () => {
      const file = fileInput.files[0];
      if (designUrl) {
        URL.revokeObjectURL(designUrl);
        designUrl = null;
      }
      designImage = null;
      updateDesignTexture();
      if (!file) {
        status.textContent = 'Choose a design image to preview it on the mug. Your file stays on this device.';
        return;
      }

      const imageUrl = URL.createObjectURL(file);
      designUrl = imageUrl;
      const image = new Image();
      image.onload = () => {
        if (designUrl !== imageUrl) {
          return;
        }
        designImage = image;
        updateDesignTexture();
        status.textContent = `Previewing ${file.name}. Your file stays on this device.`;
      };
      image.onerror = () => {
        if (designUrl === imageUrl) {
          URL.revokeObjectURL(imageUrl);
          designUrl = null;
        }
        status.textContent = 'The selected design could not be previewed. Choose a valid PNG or JPG image.';
      };
      image.src = imageUrl;
    });

    const finishDrag = event => {
      if (event.pointerId === activePointerId) {
        activePointerId = null;
        scene.classList.remove('is-dragging');
      }
    };

    scene.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' && event.button !== 0) {
        return;
      }
      activePointerId = event.pointerId;
      dragStartX = event.clientX;
      dragStartRotation = rotation;
      scene.classList.add('is-dragging');
      scene.setPointerCapture(event.pointerId);
    });
    scene.addEventListener('pointermove', event => {
      if (event.pointerId === activePointerId) {
        const width = Math.max(1, scene.getBoundingClientRect().width);
        setRotation(dragStartRotation + ((event.clientX - dragStartX) / width) * 180);
      }
    });
    scene.addEventListener('pointerup', finishDrag);
    scene.addEventListener('pointercancel', finishDrag);
    scene.addEventListener('lostpointercapture', finishDrag);
    window.addEventListener('pagehide', () => {
      window.cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('resize', resize);
      markTextureDirty = () => {};
      if (designUrl) {
        URL.revokeObjectURL(designUrl);
      }
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
    }, { once: true });
  } catch (error) {
    loadingMessage?.remove();
    showError('The interactive 3D preview could not start in this browser. You can still continue with your mug order.', error);
  }
}
