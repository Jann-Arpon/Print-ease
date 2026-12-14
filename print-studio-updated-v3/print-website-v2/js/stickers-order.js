(() => {
  const form = document.querySelector('#stickerOrderForm');
  if (!form) return;

  const steps = [...form.querySelectorAll('[data-sticker-step]')];
  const progress = document.querySelector('.sticker-progress span');
  const stepCount = document.querySelector('.sticker-step-count');
  const fileInput = form.querySelector('#stickerFile');
  const copiesInput = form.querySelector('#stickerCopies');
  const fileStatus = form.querySelector('#stickerFileStatus');
  const errorMessage = form.querySelector('#stickerError');
  const previewStage = form.querySelector('#stickerPreviewStage');
  const priceEstimate = form.querySelector('#stickerPriceEstimate');
  const summaryFile = form.querySelector('#summaryFile');
  const summaryFormat = form.querySelector('#summaryFormat');
  const summaryFileSize = form.querySelector('#summaryFileSize');
  const summaryComments = form.querySelector('#summaryComments');
  const summaryCopies = form.querySelector('#summaryCopies');
  const summaryPages = form.querySelector('#summaryPages');
  const summarySheets = form.querySelector('#summarySheets');
  const summaryPrice = form.querySelector('#summaryPrice');
  const backButton = document.querySelector('.sticker-back-link');
  const nextButton = form.querySelector('.sticker-next');
  const previousButton = form.querySelector('.sticker-previous');
  const addToCartButton = form.querySelector('[data-add-to-cart]');
  const reviewNavigation = form.querySelector('.sticker-navigation');

  const PRICE_PER_SHEET = 40;
  const MAX_COPIES = 1000;
  const MAX_TOTAL_SHEETS = 10000;
  const MAX_FILE_SIZE = 20 * 1024 * 1024;
  let currentStep = 0;
  let pdfPageCount = null;
  let previewRequest = 0;
  let previewUrl = null;

  const formatPrice = amount => `₱${amount.toFixed(2)}`;
  const getCurrentFile = () => fileInput.files?.[0] ?? null;
  const isPdf = file => file?.type === 'application/pdf' || /\.pdf$/i.test(file?.name ?? '');
  const isAllowedFile = file => {
    if (!file) return false;
    return isPdf(file) ||
      ['image/jpeg', 'image/png'].includes(file.type) ||
      /\.(jpe?g|png)$/i.test(file.name);
  };
  const getCopies = () => {
    const copies = Number(copiesInput.value);
    return Number.isInteger(copies) && copies >= 1 && copies <= MAX_COPIES ? copies : null;
  };
  const formatFileSize = size => size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(2)} MB`;

  const updateSummary = () => {
    const file = getCurrentFile();
    const copies = getCopies();
    const pages = isPdf(file) ? pdfPageCount : 1;
    const totalSheets = copies && pages ? copies * pages : null;
    const validTotal = totalSheets !== null && totalSheets <= MAX_TOTAL_SHEETS;
    const totalPrice = validTotal ? totalSheets * PRICE_PER_SHEET : null;

    priceEstimate.textContent = totalPrice === null
      ? 'Enter a valid copy count and wait for PDF page analysis to finish.'
      : `Estimated total: ${formatPrice(totalPrice)} (${totalSheets} sheet${totalSheets === 1 ? '' : 's'} × ${formatPrice(PRICE_PER_SHEET)})`;

    if (summaryFile) summaryFile.textContent = file?.name ?? 'No file selected';
    if (summaryFormat) summaryFormat.textContent = file
      ? (isPdf(file) ? 'PDF' : file.type === 'image/png' || /\.png$/i.test(file.name) ? 'PNG' : 'JPEG')
      : 'Not selected';
    if (summaryFileSize) summaryFileSize.textContent = file ? formatFileSize(file.size) : 'Not available';
    if (summaryComments) {
      summaryComments.textContent = form.querySelector('#stickerComments').value.trim()
        || 'No additional instructions';
    }
    if (summaryCopies) summaryCopies.textContent = copies?.toString() ?? 'Invalid';
    if (summaryPages) summaryPages.textContent = isPdf(file)
      ? (pdfPageCount?.toString() ?? 'Reading PDF…')
      : '1 (image)';
    if (summarySheets) summarySheets.textContent = validTotal ? totalSheets.toString() : 'Not available';
    if (summaryPrice) summaryPrice.textContent = totalPrice === null ? 'Not available' : formatPrice(totalPrice);
  };

  const setError = message => {
    errorMessage.textContent = message;
    errorMessage.hidden = !message;
  };

  const setPreviewPlaceholder = message => {
    previewStage.replaceChildren();
    const placeholder = document.createElement('p');
    placeholder.textContent = message;
    previewStage.append(placeholder);
  };

  const clearPreview = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    setPreviewPlaceholder('Upload a design to preview it here.');
  };

  const validateFile = () => {
    const file = getCurrentFile();
    if (!file) return 'Choose a PDF, PNG, or JPEG design file.';
    if (!isAllowedFile(file)) return 'Use a PDF, PNG, or JPEG design file.';
    if (file.size > MAX_FILE_SIZE) return 'The design file must be 20 MB or smaller.';
    if (isPdf(file) && !pdfPageCount) return 'Wait for PDF page analysis to finish.';

    const copies = getCopies();
    if (!copies) return `Enter a whole number between 1 and ${MAX_COPIES}.`;
    if (copies && pdfPageCount && copies * pdfPageCount > MAX_TOTAL_SHEETS) {
      return `The order cannot exceed ${MAX_TOTAL_SHEETS.toLocaleString()} printed sheets.`;
    }
    return '';
  };

  const renderImagePreview = (file, requestId) => {
    previewUrl = URL.createObjectURL(file);
    const image = new Image();
    image.alt = 'Uploaded sticker design preview';
    image.onload = () => {
      if (requestId !== previewRequest) return;
      previewStage.replaceChildren(image);
      previewStage.setAttribute('aria-label', 'Uploaded sticker design preview, A4');
      fileStatus.textContent = 'Image ready. One uploaded image counts as one printed sheet.';
    };
    image.onerror = () => {
      if (requestId !== previewRequest) return;
      clearPreview();
      fileStatus.textContent = 'The selected image could not be previewed. Try another file.';
      setError('The selected image could not be read.');
    };
    image.src = previewUrl;
  };

  const renderPdfPreview = async (file, requestId) => {
    if (!window.pdfjsLib) throw new Error('PDF preview library is unavailable.');

    const pdfjs = window.pdfjsLib;
    pdfjs.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const pdf = await loadingTask.promise;

    try {
      if (requestId !== previewRequest) return;
      const page = await pdf.getPage(1);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(1200 / baseViewport.width, 1600 / baseViewport.height);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;

      if (requestId === previewRequest) {
        previewStage.replaceChildren(canvas);
        previewStage.setAttribute('aria-label', 'First page of uploaded sticker PDF');
      }
      page.cleanup();
    } finally {
      await pdf.destroy();
    }
  };

  const handleFileChange = async () => {
    const requestId = ++previewRequest;
    const file = getCurrentFile();
    pdfPageCount = null;
    setError('');
    clearPreview();
    updateSummary();

    if (!file) {
      fileStatus.textContent = '';
      return;
    }
    if (!isAllowedFile(file)) {
      fileStatus.textContent = 'Unsupported file type.';
      setError('Use a PDF, PNG, or JPEG design file.');
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      fileStatus.textContent = 'The selected file is too large.';
      setError('The design file must be 20 MB or smaller.');
      return;
    }

    if (!isPdf(file)) {
      renderImagePreview(file, requestId);
      return;
    }

    fileStatus.textContent = 'Reading PDF page count and preparing its first-page preview…';
    try {
      const [analysis] = await Promise.all([
        window.PrintEaseDesignFiles?.analyze(file, form),
        renderPdfPreview(file, requestId)
      ]);
      if (requestId !== previewRequest) return;
      if (!analysis?.pageCount || !Number.isInteger(analysis.pageCount)) {
        throw new Error('Could not determine the PDF page count.');
      }

      pdfPageCount = analysis.pageCount;
      updateSummary();
      fileStatus.textContent = `${pdfPageCount} page${pdfPageCount === 1 ? '' : 's'} detected. The first page is shown in the preview.`;
      setError('');
    } catch (error) {
      if (requestId !== previewRequest) return;
      console.error('Sticker PDF preview failed:', error);
      fileStatus.textContent = 'The PDF could not be analyzed or previewed.';
      setError('This PDF could not be prepared. Please choose another PDF or an image file.');
      updateSummary();
    }
  };

  const showStep = index => {
    currentStep = index;
    steps.forEach((step, stepIndex) => {
      step.hidden = stepIndex !== index;
    });
    stepCount.textContent = `Step ${index + 1} of ${steps.length}`;
    progress.style.width = `${((index + 1) / steps.length) * 100}%`;
    nextButton.hidden = index !== 0;
    reviewNavigation.hidden = index === 0;
    previousButton.hidden = index === 0;
    previousButton.textContent = 'Back to design';
    addToCartButton.hidden = index === 0;
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const fillReview = () => {
    const file = getCurrentFile();
    const copies = getCopies();
    const sheets = copies * (isPdf(file) ? pdfPageCount : 1);
    summaryFile.textContent = file.name;
    summaryCopies.textContent = copies.toString();
    summaryFormat.textContent = isPdf(file)
      ? 'PDF'
      : file.type === 'image/png' || /\.png$/i.test(file.name) ? 'PNG' : 'JPEG';
    summaryFileSize.textContent = formatFileSize(file.size);
    summaryPages.textContent = isPdf(file) ? pdfPageCount.toString() : '1 (image)';
    summarySheets.textContent = sheets.toString();
    summaryPrice.textContent = formatPrice(sheets * PRICE_PER_SHEET);
    summaryComments.textContent = form.querySelector('#stickerComments').value.trim()
      || 'No additional instructions';
  };

  fileInput.addEventListener('change', handleFileChange);
  copiesInput.addEventListener('input', () => {
    updateSummary();
    if (currentStep === 0 && getCurrentFile()) setError(validateFile());
  });
  form.querySelector('#stickerComments').addEventListener('input', updateSummary);
  nextButton.addEventListener('click', () => {
    const validationError = validateFile();
    if (validationError) {
      setError(validationError);
      return;
    }
    setError('');
    fillReview();
    showStep(1);
  });
  previousButton.addEventListener('click', () => showStep(0));
  backButton.addEventListener('click', event => {
    event.preventDefault();
    if (currentStep === 0) {
      window.location.href = '../index.html#services';
      return;
    }
    showStep(currentStep - 1);
  });

  window.addEventListener('pagehide', () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  });

  updateSummary();
  showStep(0);
})();
