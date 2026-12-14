(() => {
  const form = document.querySelector('#flyerOrderForm, #brochureOrderForm');
  if (!form) return;

  const steps = [...form.querySelectorAll('[data-print-step]')];
  const stepCount = document.querySelector('.marketing-step-count');
  const progress = document.querySelector('.marketing-progress span');
  const copiesInput = form.querySelector('#marketingCopies');
  const fileInput = form.querySelector('#marketingFile');
  const fileStatus = form.querySelector('#marketingFileStatus');
  const preview = form.querySelector('#marketingPreview');
  const navigation = form.querySelector('.marketing-navigation');
  const backButton = form.querySelector('.marketing-back');
  const addToCartButton = form.querySelector('[data-add-to-cart]');
  const nextButtons = [...form.querySelectorAll('[data-print-next]')];
  const pricePerCopy = { 'Front page only': 40, 'Back to back': 80 };
  const maxCopies = 1000;
  const maxFileSize = 20 * 1024 * 1024;
  const pdfOnly = form.id === 'brochureOrderForm';
  const brochureInstructions = 'A 1-page PDF prints front-only. A PDF with 2 or more pages prints pages 1–2 back to back; extra pages are ignored.';
  const uploadTypeMessage = pdfOnly
    ? 'Upload a PDF brochure design.'
    : 'Upload a PDF, PNG, or JPEG design.';
  let currentStep = 0;
  let pdfPageCount = null;
  let previewRequest = 0;
  let previewUrls = [];

  const getPrintSides = () => pdfOnly
    ? pdfPageCount === null
      ? ''
      : pdfPageCount === 1
        ? 'Front page only'
        : 'Back to back'
    : form.querySelector('[name="printSides"]:checked')?.value || '';
  const syncPrintSides = () => {
    if (pdfOnly) form.elements.namedItem('printSides').value = getPrintSides();
  };
  const getCopies = () => {
    const copies = Number(copiesInput.value);
    return Number.isInteger(copies) && copies >= 1 && copies <= maxCopies ? copies : null;
  };
  const getFile = () => fileInput.files?.[0] ?? null;
  const isPdf = file => file?.type === 'application/pdf' || /\.pdf$/i.test(file?.name ?? '');
  const isImage = file => ['image/png', 'image/jpeg'].includes(file?.type)
    || /\.(png|jpe?g)$/i.test(file?.name ?? '');
  const isSupportedFile = file => isPdf(file) || (!pdfOnly && isImage(file));
  const formatPrice = amount => `₱${amount.toFixed(2)}`;

  const updatePrice = () => {
    const copies = getCopies();
    const priceElement = form.querySelector('#marketingPrice');
    syncPrintSides();
    if (!copies) {
      priceElement.textContent = `Enter a quantity from 1 to ${maxCopies}.`;
      return;
    }

    const rate = pricePerCopy[getPrintSides()];
    if (!rate) {
      priceElement.textContent = pdfOnly
        ? 'Upload a PDF to calculate the layout and total.'
        : 'Choose a print option.';
      return;
    }

    priceElement.textContent = `Estimated total: ${formatPrice(copies * rate)} (${copies} ${copies === 1 ? 'copy' : 'copies'} × ${formatPrice(rate)})`;
  };

  const setError = (stepIndex, message) => {
    const error = steps[stepIndex].querySelector('.marketing-error');
    error.textContent = message;
    error.hidden = !message;
  };

  const clearPreview = () => {
    previewUrls.forEach(url => URL.revokeObjectURL(url));
    previewUrls = [];
    preview.replaceChildren();
    const placeholder = document.createElement('p');
    placeholder.textContent = 'Upload a design to preview it here.';
    preview.append(placeholder);
  };

  const makePreviewFigure = (pageNumber, content) => {
    const figure = document.createElement('figure');
    figure.className = 'marketing-preview-page';
    const caption = document.createElement('figcaption');
    caption.textContent = `Page ${pageNumber}`;
    figure.append(caption, content);
    return figure;
  };

  const renderImage = (file, requestId) => {
    const url = URL.createObjectURL(file);
    previewUrls.push(url);
    const image = new Image();
    image.alt = 'Uploaded print design';
    image.onload = () => {
      if (requestId !== previewRequest) return;
      preview.replaceChildren(makePreviewFigure(1, image));
      fileStatus.textContent = 'Image ready. It contains one printable page.';
    };
    image.onerror = () => {
      if (requestId !== previewRequest) return;
      fileStatus.textContent = 'The selected image could not be previewed. Choose another file.';
    };
    image.src = url;
  };

  const renderPdf = async (file, requestId) => {
    if (!window.pdfjsLib) throw new Error('PDF preview library is unavailable.');

    const pdfjs = window.pdfjsLib;
    pdfjs.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const pdf = await loadingTask.promise;

    try {
      if (requestId !== previewRequest) return;
      const figures = [];
      for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, 2); pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const baseViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(1200 / baseViewport.width, 1600 / baseViewport.height);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        figures.push(makePreviewFigure(pageNumber, canvas));
        page.cleanup();
      }
      if (requestId === previewRequest) preview.replaceChildren(...figures);
    } finally {
      await pdf.destroy();
    }
  };

  const validateOptions = () => {
    if (!getCopies()) return `Enter a whole number from 1 to ${maxCopies}.`;
    if (!pdfOnly && !getPrintSides()) return 'Choose a print option.';
    if (form.elements.namedItem('paperType')?.value !== 'c2s') {
      return 'Flyers and brochures are printed on C2S paper.';
    }
    return '';
  };

  const validateUpload = () => {
    const file = getFile();
    if (!file) return uploadTypeMessage;
    if (file.size > maxFileSize) return 'The design file must be 20 MB or smaller.';
    if (!isSupportedFile(file)) return uploadTypeMessage;

    if (pdfOnly) {
      if (pdfPageCount === null) return 'Wait for the PDF page count and preview to finish.';
      return pdfPageCount < 1 ? 'The PDF must contain at least one page.' : '';
    }

    const expectedPages = getPrintSides() === 'Back to back' ? 2 : 1;
    if (isPdf(file) && pdfPageCount === null) return 'Wait for the PDF page count and preview to finish.';
    const actualPages = isPdf(file) ? pdfPageCount : 1;
    if (actualPages !== expectedPages) {
      return expectedPages === 2
        ? 'Back to back printing needs a two-page PDF, one page for each side.'
        : 'Front page only needs a one-page design. Choose Back to back for a two-page PDF.';
    }
    if (expectedPages === 2 && !isPdf(file)) {
      return 'Back to back printing needs a two-page PDF design.';
    }
    return '';
  };

  const fillReview = () => {
    const file = getFile();
    const copies = getCopies();
    const sides = getPrintSides();
    const pages = isPdf(file) ? pdfPageCount : 1;
    const printedPages = pdfOnly ? Math.min(pages, 2) : pages;
    const printPrice = pricePerCopy[sides] * copies;

    syncPrintSides();
    form.querySelector('#summaryPrintSides').textContent = sides;
    form.querySelector('#summaryCopies').textContent = copies.toString();
    form.querySelector('#summaryFile').textContent = file.name;
    form.querySelector('#summaryPages').textContent = pages.toString();
    const summaryPrintedPages = form.querySelector('#summaryPrintedPages');
    if (summaryPrintedPages) {
      const extraPages = pages - printedPages;
      summaryPrintedPages.textContent = pdfOnly
        ? printedPages === 1
          ? 'Page 1 only (front)'
          : `Pages 1–2${extraPages > 0
            ? `; ${extraPages} extra ${extraPages === 1 ? 'page' : 'pages'} ignored`
            : ' (back to back)'}`
        : String(printedPages);
    }
    form.querySelector('#summaryComments').textContent =
      form.querySelector('#marketingComments').value.trim() || 'No additional instructions';
    form.querySelector('#summaryPrice').textContent = formatPrice(printPrice);
  };

  const showStep = index => {
    currentStep = index;
    steps.forEach((step, stepIndex) => {
      step.hidden = stepIndex !== index;
    });
    stepCount.textContent = `STEP ${index + 1} OF ${steps.length}`;
    progress.style.width = `${((index + 1) / steps.length) * 100}%`;
    navigation.hidden = index === 0;
    backButton.textContent = index === 1 ? 'Back to options' : 'Back to design';
    addToCartButton.hidden = index !== steps.length - 1;
    setError(index, '');
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  copiesInput.addEventListener('input', updatePrice);
  form.querySelectorAll('[name="printSides"]').forEach(input => {
    input.addEventListener('change', updatePrice);
  });

  fileInput.addEventListener('change', async () => {
    const requestId = ++previewRequest;
    const file = getFile();
    pdfPageCount = null;
    syncPrintSides();
    updatePrice();
    clearPreview();
    setError(1, '');
    if (!file) {
      fileStatus.textContent = pdfOnly
        ? brochureInstructions
        : 'Use a one-page design for Front page only or a two-page design for Back to back.';
      updatePrice();
      return;
    }
    if (file.size > maxFileSize) {
      fileStatus.textContent = 'The selected file is too large.';
      setError(1, 'The design file must be 20 MB or smaller.');
      updatePrice();
      return;
    }
    if (!isSupportedFile(file)) {
      fileStatus.textContent = pdfOnly
        ? 'Brochure designs must be PDFs.'
        : 'Unsupported file type.';
      setError(1, uploadTypeMessage);
      updatePrice();
      return;
    }

    if (isImage(file)) {
      renderImage(file, requestId);
      return;
    }

    fileStatus.textContent = 'Reading PDF pages and preparing the preview…';
    try {
      const [analysis] = await Promise.all([
        window.PrintEaseDesignFiles.analyze(file, form),
        renderPdf(file, requestId)
      ]);
      if (requestId !== previewRequest) return;
      if (!Number.isInteger(analysis?.pageCount) || analysis.pageCount < 1) {
        throw new Error('Could not read the PDF page count.');
      }
      pdfPageCount = analysis.pageCount;
      syncPrintSides();
      const extraPageCount = pdfPageCount - 2;
      const ignoredPages = extraPageCount > 0
        ? `; the remaining ${extraPageCount} ${extraPageCount === 1 ? 'page' : 'pages'} will be ignored.`
        : '.';
      fileStatus.textContent = pdfOnly
        ? pdfPageCount === 1
          ? `1 page detected. It will print front-only (${formatPrice(pricePerCopy['Front page only'])} per copy).`
          : `${pdfPageCount} pages detected. Pages 1–2 will print back to back (${formatPrice(pricePerCopy['Back to back'])} per copy)${ignoredPages}`
        : pdfPageCount === 1
          ? 'One page detected and previewed.'
          : pdfPageCount === 2
            ? 'Two pages detected. Both sides are previewed below.'
            : `${pdfPageCount} pages detected. Only one- or two-page designs are supported.`;
      updatePrice();
    } catch (error) {
      if (requestId !== previewRequest) return;
      console.error('Could not prepare the flyer/brochure PDF preview.', error);
      fileStatus.textContent = 'The PDF could not be read or previewed. Choose another file.';
      setError(1, 'The PDF could not be prepared. Please choose another PDF.');
    }
  });

  nextButtons.forEach(button => {
    button.addEventListener('click', () => {
      const error = currentStep === 0 ? validateOptions() : validateUpload();
      if (error) {
        setError(currentStep, error);
        return;
      }
      if (currentStep === 1) fillReview();
      showStep(currentStep + 1);
    });
  });

  backButton.addEventListener('click', () => showStep(currentStep - 1));
  window.addEventListener('pagehide', () => {
    previewUrls.forEach(url => URL.revokeObjectURL(url));
  });

  updatePrice();
  showStep(0);
})();
