const designAnalysisCache = new WeakMap();
let activePreviewUrl = null;
let previewDialog = null;

const getFileKind = file => {
  const fileName = (file.name || '').toLowerCase();
  if (file.type === 'application/pdf' || fileName.endsWith('.pdf')) {
    return 'pdf';
  }
  if ((file.type || '').startsWith('image/') || /\.(png|jpe?g)$/i.test(fileName)) {
    return 'image';
  }
  return 'unknown';
};

const readFormValue = (form, options, name) => {
  const field = form?.elements.namedItem(name);
  return field?.value || options?.[name] || '';
};

const getAnalysisContext = (source, options = {}) => {
  const form = typeof source === 'object' && source?.elements ? source : null;
  const formId = form?.id || source || '';
  let targetWidthInches = null;
  let targetHeightInches = null;
  let targetName = '';

  if (formId === 'paperOrderForm') {
    const paperSize = readFormValue(form, options, 'paperSize');
    const dimensions = paperSize.match(/([\d.]+)\s*[×x]\s*([\d.]+)\s*in/i);
    if (dimensions) {
      targetWidthInches = Number(dimensions[1]);
      targetHeightInches = Number(dimensions[2]);
      targetName = paperSize;
    }
  } else if (formId === 'pictureOrderForm') {
    const pictureLayout = readFormValue(form, options, 'pictureLayout');
    const photoSize = pictureLayout === '1x1' ? 1 : 2;
    targetWidthInches = photoSize;
    targetHeightInches = photoSize;
    targetName = `${photoSize} × ${photoSize} in photo print`;
  } else if (formId === 'stickerOrderForm') {
    targetWidthInches = 8.27;
    targetHeightInches = 11.69;
    targetName = 'A4 sticker sheet';
  } else if (formId === 'flyerOrderForm' || formId === 'brochureOrderForm') {
    targetWidthInches = 8.27;
    targetHeightInches = 11.69;
    targetName = 'A4 C2S sheet';
  } else if (formId === 'tarpOrderForm') {
    const widthFeet = Number(readFormValue(form, options, 'width'));
    const heightFeet = Number(readFormValue(form, options, 'height'));
    if (widthFeet > 0 && heightFeet > 0) {
      targetWidthInches = widthFeet * 12;
      targetHeightInches = heightFeet * 12;
      targetName = `${widthFeet} ft × ${heightFeet} ft tarp`;
    }
  } else if (formId === 'mugOrderForm') {
    targetWidthInches = 8;
    targetHeightInches = 3.5;
    targetName = '8 × 3.5 in mug print area';
  }

  return {
    formId,
    targetWidthInches,
    targetHeightInches,
    targetName,
    maxPdfPagesToInspect: formId === 'brochureOrderForm' ? 2 : 100
  };
};

const formatInches = value => Number(value.toFixed(2)).toString();

const comparePageToTarget = (page, context, warnings, notes) => {
  if (!context.targetWidthInches || !context.targetHeightInches) {
    return;
  }

  const targetWidth = context.targetWidthInches;
  const targetHeight = context.targetHeightInches;
  const withinTolerance = (width, height) => (
    Math.abs(width - targetWidth) <= 0.2
    && Math.abs(height - targetHeight) <= 0.2
  );
  const rotatedMatch = withinTolerance(page.height, page.width);
  if (withinTolerance(page.width, page.height)) {
    return;
  }
  if (rotatedMatch) {
    warnings.add(`A page is rotated relative to ${context.targetName}; check its orientation before printing.`);
    return;
  }

  notes.add(`Some pages may use a different layout than ${context.targetName}. Preview the document to see how they fit.`);
};

const inspectPdf = async (file, context) => {
  if (!window.pdfjsLib) {
    throw new Error('PDF inspection is unavailable. Check your internet connection and reload the page.');
  }

  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await window.pdfjsLib.getDocument({ data }).promise;
  try {
    const warnings = new Set();
    const notes = new Set();
    const firstPage = await pdf.getPage(1);
    const firstViewport = firstPage.getViewport({ scale: 1 });
    const firstSize = {
      width: firstViewport.width / 72,
      height: firstViewport.height / 72
    };
    const pageCount = pdf.numPages;
    const pagesToInspect = Math.min(pageCount, context.maxPdfPagesToInspect);
    firstPage.cleanup();
    comparePageToTarget({ ...firstSize, number: 1 }, context, warnings, notes);

    for (let pageNumber = 2; pageNumber <= pagesToInspect; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const size = {
        width: viewport.width / 72,
        height: viewport.height / 72
      };
      page.cleanup();

      if (Math.abs(size.width - firstSize.width) > 0.2
        || Math.abs(size.height - firstSize.height) > 0.2) {
        notes.add('This PDF may contain pages with different layouts. Preview them to see how they fit.');
      }
      comparePageToTarget({ ...size, number: pageNumber }, context, warnings, notes);
    }
    if (pageCount > pagesToInspect && context.formId !== 'brochureOrderForm') {
      warnings.add(`Only the first ${pagesToInspect} pages were checked for size and orientation.`);
    }

    return {
      kind: 'pdf',
      pageCount,
      summary: `PDF · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · first page ${formatInches(firstSize.width)} × ${formatInches(firstSize.height)} in. Embedded image resolution cannot be measured automatically.`,
      warnings: [...warnings],
      notes: [...notes]
    };
  } finally {
    await pdf.destroy();
  }
};

const inspectImage = async (file, context) => {
  if (typeof window.createImageBitmap !== 'function') {
    throw new Error('Image inspection is unavailable in this browser.');
  }
  const bitmap = await window.createImageBitmap(file);
  const width = bitmap.width;
  const height = bitmap.height;
  bitmap.close();
  const warnings = [];
  let dpi = null;

  if (context.targetWidthInches && context.targetHeightInches) {
    const directDpi = Math.min(
      width / context.targetWidthInches,
      height / context.targetHeightInches
    );
    const rotatedDpi = Math.min(
      width / context.targetHeightInches,
      height / context.targetWidthInches
    );
    const rotateToFit = rotatedDpi > directDpi;
    dpi = Math.max(directDpi, rotatedDpi);

    const imageRatio = rotateToFit ? height / width : width / height;
    const targetRatio = context.targetWidthInches / context.targetHeightInches;
    if (rotateToFit) {
      warnings.push(`The image is oriented differently from the ${context.targetName}; it may need to be rotated.`);
    } else if (Math.abs((imageRatio / targetRatio) - 1) > 0.15) {
      warnings.push(`The image proportions differ from the ${context.targetName}; it may be cropped or leave blank space.`);
    }
    if (dpi < 150) {
      warnings.push(`Estimated resolution is about ${Math.round(dpi)} DPI at the selected size, below the 150 DPI warning threshold.`);
    }
  } else if (context.formId === 'tshirtOrderForm' && Math.max(width, height) < 1000) {
    warnings.push('This image is under 1000 pixels on its longest side and may look soft when printed on a T-shirt.');
  }

  const resolution = dpi === null
    ? context.formId === 'tshirtOrderForm'
      ? 'T-shirt print area is not specified, so DPI cannot be estimated.'
      : 'Print dimensions are not specified, so DPI cannot be estimated.'
    : `about ${Math.round(dpi)} DPI at the selected size`;

  return {
    kind: 'image',
    pixelWidth: width,
    pixelHeight: height,
    summary: `Image · ${width.toLocaleString()} × ${height.toLocaleString()} px · ${resolution}`,
    warnings
  };
};

const analyzeFile = async (file, context) => {
  try {
    const kind = getFileKind(file);
    if (kind === 'pdf') {
      return await inspectPdf(file, context);
    }
    if (kind === 'image') {
      return await inspectImage(file, context);
    }
    return {
      kind,
      summary: 'This file type cannot be checked automatically.',
      warnings: ['Preview and automatic quality checks may not be available for this file type.']
    };
  } catch (error) {
    console.error(`Could not inspect design file "${file.name}".`, error);
    return {
      kind: getFileKind(file),
      summary: 'Automatic checks could not read this design file.',
      warnings: ['The file can still be submitted, but its size and resolution could not be checked.']
    };
  }
};

const analyze = (file, source, options = {}) => {
  const context = getAnalysisContext(source, options);
  const cacheKey = JSON.stringify(context);
  let fileCache = designAnalysisCache.get(file);
  if (!fileCache) {
    fileCache = new Map();
    designAnalysisCache.set(file, fileCache);
  }
  if (!fileCache.has(cacheKey)) {
    fileCache.set(cacheKey, analyzeFile(file, context));
  }
  return fileCache.get(cacheKey);
};

const renderCheck = (container, analysis) => {
  container.replaceChildren();
  const notes = analysis.notes || [];
  const summary = document.createElement('p');
  summary.className = 'design-file-check-summary';
  summary.textContent = analysis.summary;
  container.append(summary);

  if (analysis.warnings.length) {
    container.classList.add('design-file-check--warning');
    const warningList = document.createElement('ul');
    warningList.className = 'design-file-warning-list';
    analysis.warnings.forEach(warning => {
      const item = document.createElement('li');
      item.textContent = warning;
      warningList.append(item);
    });
    const note = document.createElement('p');
    note.className = 'design-file-check-note';
    note.textContent = 'These are warnings only; you can still continue.';
    container.append(warningList, note);
    notes.forEach(message => {
      const info = document.createElement('p');
      info.className = 'design-file-check-info';
      info.textContent = `Note: ${message}`;
      container.append(info);
    });
  } else {
    container.classList.remove('design-file-check--warning');
    if (notes.length) {
      notes.forEach(message => {
        const info = document.createElement('p');
        info.className = 'design-file-check-info';
        info.textContent = `Note: ${message}`;
        container.append(info);
      });
    } else {
      const okay = document.createElement('p');
      okay.className = 'design-file-check-ok';
      okay.textContent = 'No automatic size or resolution warnings found. Please review the preview.';
      container.append(okay);
    }
  }
};

const ensurePreviewDialog = () => {
  if (previewDialog) {
    return previewDialog;
  }

  previewDialog = document.createElement('dialog');
  previewDialog.className = 'design-file-preview-dialog';
  previewDialog.setAttribute('aria-labelledby', 'designFilePreviewTitle');
  const panel = document.createElement('div');
  panel.className = 'design-file-preview-panel';
  const header = document.createElement('header');
  header.className = 'design-file-preview-header';
  const title = document.createElement('h2');
  title.id = 'designFilePreviewTitle';
  const closeButton = document.createElement('button');
  closeButton.className = 'design-file-preview-close';
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', 'Close design preview');
  closeButton.textContent = '×';
  const content = document.createElement('div');
  content.className = 'design-file-preview-content';
  const footer = document.createElement('footer');
  footer.className = 'design-file-preview-footer';
  const downloadLink = document.createElement('a');
  downloadLink.className = 'design-file-preview-download';
  downloadLink.textContent = 'Download';
  downloadLink.download = '';
  header.append(title, closeButton);
  footer.append(downloadLink);
  panel.append(header, content, footer);
  previewDialog.append(panel);
  document.body.append(previewDialog);

  closeButton.addEventListener('click', () => previewDialog.close());
  previewDialog.addEventListener('click', event => {
    if (event.target === previewDialog) {
      previewDialog.close();
    }
  });
  previewDialog.addEventListener('close', () => {
    content.replaceChildren();
    downloadLink.removeAttribute('href');
    if (activePreviewUrl) {
      URL.revokeObjectURL(activePreviewUrl);
      activePreviewUrl = null;
    }
  });
  return previewDialog;
};

const showPreview = (file, fileName, fileType = file.type) => {
  const dialog = ensurePreviewDialog();
  const title = dialog.querySelector('#designFilePreviewTitle');
  const content = dialog.querySelector('.design-file-preview-content');
  const downloadLink = dialog.querySelector('.design-file-preview-download');
  if (activePreviewUrl) {
    URL.revokeObjectURL(activePreviewUrl);
  }

  const isPdf = fileType === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf');
  const previewBlob = isPdf ? new Blob([file], { type: 'application/pdf' }) : file;
  activePreviewUrl = URL.createObjectURL(previewBlob);
  title.textContent = fileName;
  downloadLink.href = activePreviewUrl;
  downloadLink.download = fileName;
  content.replaceChildren();

  if (isPdf) {
    const frame = document.createElement('iframe');
    frame.className = 'design-file-preview-frame';
    frame.title = `Preview of ${fileName}`;
    frame.src = activePreviewUrl;
    content.append(frame);
  } else {
    const image = document.createElement('img');
    image.className = 'design-file-preview-image';
    image.src = activePreviewUrl;
    image.alt = `Preview of ${fileName}`;
    content.append(image);
  }

  dialog.showModal();
};

const createCheckPanel = className => {
  const panel = document.createElement('div');
  panel.className = `design-file-check ${className}`;
  panel.setAttribute('role', 'status');
  panel.setAttribute('aria-live', 'polite');
  return panel;
};

const initializeFileInput = fileInput => {
  const form = fileInput.form;
  if (!form) {
    return;
  }
  const uploadLabel = fileInput.closest('label');
  const uploadAnchor = uploadLabel?.nextElementSibling || uploadLabel;
  const uploadPanel = createCheckPanel('design-file-check--upload');
  const uploadButton = document.createElement('button');
  uploadButton.className = 'design-file-preview-button';
  uploadButton.type = 'button';
  uploadButton.textContent = 'Preview design';
  uploadButton.disabled = true;
  const uploadResults = document.createElement('div');
  uploadResults.className = 'design-file-check-results';
  uploadPanel.append(uploadButton, uploadResults);
  uploadPanel.hidden = true;
  uploadAnchor?.insertAdjacentElement('afterend', uploadPanel);

  const steps = [...form.querySelectorAll(
    '[data-paper-step], [data-tarp-step], [data-sticker-step], [data-tshirt-step], [data-mug-step]'
  )];
  const reviewStep = steps[steps.length - 1];
  const reviewPanel = reviewStep ? createCheckPanel('design-file-check--review') : null;
  const reviewButton = reviewPanel ? document.createElement('button') : null;
  const reviewResults = reviewPanel ? document.createElement('div') : null;
  if (reviewPanel && reviewButton && reviewResults) {
    reviewButton.className = 'design-file-preview-button';
    reviewButton.type = 'button';
    reviewButton.textContent = 'Preview design';
    reviewButton.disabled = true;
    reviewResults.className = 'design-file-check-results';
    reviewPanel.append(reviewButton, reviewResults);
    const summary = reviewStep.querySelector('dl');
    if (summary) {
      summary.insertAdjacentElement('afterend', reviewPanel);
    } else {
      reviewStep.prepend(reviewPanel);
    }
    reviewPanel.hidden = true;
  }

  const state = { requestId: 0 };
  const refresh = async () => {
    const requestId = ++state.requestId;
    const file = fileInput.files[0];
    if (!file) {
      uploadPanel.hidden = true;
      if (reviewPanel) {
        reviewPanel.hidden = true;
      }
      return;
    }

    uploadPanel.hidden = false;
    uploadButton.disabled = true;
    uploadResults.textContent = 'Checking file dimensions and resolution...';
    if (reviewPanel && reviewResults && reviewButton) {
      reviewPanel.hidden = false;
      reviewButton.disabled = true;
      reviewResults.textContent = 'Checking file dimensions and resolution...';
    }

    const analysis = await analyze(file, form);
    if (requestId !== state.requestId) {
      return;
    }
    if (fileInput.files[0] !== file) {
      uploadPanel.hidden = true;
      if (reviewPanel) {
        reviewPanel.hidden = true;
      }
      return;
    }
    renderCheck(uploadResults, analysis);
    uploadButton.disabled = false;
    if (reviewPanel && reviewResults && reviewButton) {
      renderCheck(reviewResults, analysis);
      reviewButton.disabled = false;
    }
  };

  uploadButton.addEventListener('click', () => {
    const file = fileInput.files[0];
    if (file) {
      showPreview(file, file.name, file.type);
    }
  });
  reviewButton?.addEventListener('click', () => {
    const file = fileInput.files[0];
    if (file) {
      showPreview(file, file.name, file.type);
    }
  });
  fileInput.addEventListener('change', refresh);

  const dimensionsFields = new Set(['paperSize', 'width', 'height']);
  form.addEventListener('change', event => {
    if (event.target !== fileInput && dimensionsFields.has(event.target.name)) {
      refresh();
    }
  });
};

document.querySelectorAll('input[type="file"]').forEach(initializeFileInput);

window.PrintEaseDesignFiles = Object.freeze({
  analyze,
  renderCheck,
  showPreview
});
