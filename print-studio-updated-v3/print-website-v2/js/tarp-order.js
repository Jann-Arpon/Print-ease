const tarpOrder = document.querySelector('#tarpOrder');

if (tarpOrder) {
  const tarpWidth = document.querySelector('#tarpWidth');
  const tarpHeight = document.querySelector('#tarpHeight');
  const tarpQuantity = document.querySelector('#tarpQuantity');
  const tarpFile = document.querySelector('#tarpFile');
  const tarpFileStatus = document.querySelector('#tarpFileStatus');
  const tarpPreview = document.querySelector('#tarpPreview');
  const tarpPreviewShape = document.querySelector('#tarpPreviewShape');
  const tarpPreviewDesign = document.querySelector('#tarpPreviewDesign');
  const tarpPreviewDimensions = document.querySelector('#tarpPreviewDimensions');
  const tarpPreviewGridInfo = document.querySelector('#tarpPreviewGridInfo');
  const tarpPreviewPrice = document.querySelector('#tarpPreviewPrice');
  const tarpSizeStatus = document.querySelector('#tarpSizeStatus');
  const tarpStepCount = document.querySelector('#tarpStepCount');
  const tarpInspiration = document.querySelector('.tarp-inspiration');
  const tarpPrevious = document.querySelector('#tarpPrevious');
  const tarpNext = document.querySelector('#tarpNext');
  const tarpError = document.querySelector('#tarpError');
  const tarpBackLink = document.querySelector('.tarp-back-link');
  const tarpSteps = [...tarpOrder.querySelectorAll('[data-tarp-step]')];
  const acceptedTypes = ['image/png', 'image/jpeg'];
  const acceptedExtensions = ['.png', '.jpg', '.jpeg'];
  let currentTarpStep = 0;
  let tarpDesignPreviewUrl = null;
  const pricePerSquareFoot = 15;

  const formatDimension = value => Number(value.toFixed(2)).toString();
  const formatPrice = amount => new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2
  }).format(amount);

  const getTarpDimensions = () => ({
    width: tarpWidth.valueAsNumber,
    height: tarpHeight.valueAsNumber
  });

  const getTarpQuantity = () => tarpQuantity.valueAsNumber;

  const hasValidTarpDimensions = () => {
    const { width, height } = getTarpDimensions();
    return Number.isFinite(width)
      && Number.isFinite(height)
      && width >= 0.1
      && height >= 0.1
      && width <= 6
      && height <= 6;
  };

  const hasValidTarpQuantity = () => Number.isInteger(getTarpQuantity())
    && getTarpQuantity() >= 1
    && getTarpQuantity() <= 100;

  const updateTarpPreview = () => {
    const { width, height } = getTarpDimensions();
    const widthValid = Number.isFinite(width) && width >= 0.1 && width <= 6;
    const heightValid = Number.isFinite(height) && height >= 0.1 && height <= 6;
    const isValid = widthValid && heightValid;

    tarpWidth.setAttribute('aria-invalid', String(!widthValid));
    tarpHeight.setAttribute('aria-invalid', String(!heightValid));

    if (!isValid) {
      tarpPreviewShape.hidden = true;
      tarpPreviewPrice.hidden = true;
      tarpPreviewDimensions.textContent = 'Enter a valid size';
      tarpPreviewGridInfo.textContent = 'Enter a valid size to calculate the grid and area.';
      tarpSizeStatus.textContent = 'Each side must be at least 0.1 ft and no more than 6 ft.';
      tarpSizeStatus.classList.add('tarp-size-status--error');
      return;
    }

    const longestSide = Math.max(width, height);
    tarpPreviewShape.style.width = `${(width / longestSide) * 100}%`;
    tarpPreviewShape.style.height = `${(height / longestSide) * 100}%`;
    tarpPreviewShape.style.setProperty('--tarp-grid-width', `${100 / width}%`);
    tarpPreviewShape.style.setProperty('--tarp-grid-height', `${100 / height}%`);
    const designDescription = tarpPreviewDesign.hidden ? '' : ', showing the uploaded design';
    tarpPreviewShape.setAttribute(
      'aria-label',
      `Tarp preview, ${formatDimension(width)} ft wide by ${formatDimension(height)} ft high, with grid lines at 1 ft intervals${designDescription}`
    );
    tarpPreviewShape.hidden = false;
    tarpPreviewPrice.hidden = false;
    tarpPreviewDimensions.textContent = `${formatDimension(width)} ft × ${formatDimension(height)} ft`;
    tarpPreviewGridInfo.textContent = `Grid lines mark 1 ft intervals; each full square is 1 sq ft. Total area: ${formatDimension(width * height)} sq ft.`;
    // Quantity-aware preview
    const quantity = hasValidTarpQuantity() ? getTarpQuantity() : 1;
    tarpPreviewPrice.textContent = `Estimated price: ${formatPrice(width * height * pricePerSquareFoot * quantity)} (${quantity} ${quantity === 1 ? 'tarp' : 'tarps'})`;
    tarpSizeStatus.textContent = tarpPreviewDesign.hidden
      ? 'Preview proportions are to scale.'
      : 'Your design is fitted inside the preview; proportions are to scale.';
    tarpSizeStatus.classList.remove('tarp-size-status--error');
    document.querySelector('#tarpSelectedSize').textContent = tarpPreviewDimensions.textContent;
  };

  const getTarpFileError = () => {
    const file = tarpFile.files[0];
    if (!file) {
      return 'Choose a PNG or JPG/JPEG image to continue.';
    }

    const fileName = file.name.toLowerCase();
    const hasAcceptedExtension = acceptedExtensions.some(extension => fileName.endsWith(extension));
    if (!acceptedTypes.includes(file.type) && !(file.type === '' && hasAcceptedExtension)) {
      return 'That file type is not supported. Choose a PNG or JPG/JPEG image.';
    }

    return '';
  };

  const formatFileSize = bytes => {
    if (bytes < 1024) {
      return `${bytes} bytes`;
    }
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const clearTarpDesignPreview = () => {
    if (tarpDesignPreviewUrl) {
      URL.revokeObjectURL(tarpDesignPreviewUrl);
      tarpDesignPreviewUrl = null;
    }
    tarpPreviewDesign.removeAttribute('src');
    tarpPreviewDesign.hidden = true;
  };

  const showTarpDesignPreview = file => {
    clearTarpDesignPreview();
    if (!file) {
      updateTarpPreview();
      return;
    }

    let previewUrl;
    try {
      previewUrl = URL.createObjectURL(file);
    } catch (error) {
      console.error('Could not create the tarpaulin design preview.', error);
      tarpSizeStatus.textContent = 'Your design was selected, but its preview could not be displayed.';
      return;
    }
    tarpDesignPreviewUrl = previewUrl;
    tarpPreviewDesign.onload = () => {
      if (tarpDesignPreviewUrl !== previewUrl) {
        return;
      }
      tarpPreviewDesign.hidden = false;
      updateTarpPreview();
    };
    tarpPreviewDesign.onerror = () => {
      if (tarpDesignPreviewUrl !== previewUrl) {
        return;
      }
      clearTarpDesignPreview();
      tarpSizeStatus.textContent = 'The selected image could not be previewed. Choose a valid PNG or JPG image.';
    };
    tarpPreviewDesign.src = previewUrl;
  };

  const fillTarpSummary = () => {
    const { width, height } = getTarpDimensions();
    const file = tarpFile.files[0];
    const extension = file.name.split('.').pop().toLowerCase();
    document.querySelector('#summaryWidth').textContent = `${formatDimension(width)} ft`;
    document.querySelector('#summaryHeight').textContent = `${formatDimension(height)} ft`;
    document.querySelector('#summaryFile').textContent = file.name;
    document.querySelector('#summaryFormat').textContent = extension.toUpperCase();
    document.querySelector('#summaryFileSize').textContent = formatFileSize(file.size);
    const quantity = getTarpQuantity();
    const comments = document.querySelector('#tarpComments').value.trim();
    document.querySelector('#summaryQuantity').textContent = String(quantity);
    document.querySelector('#summaryComments').textContent = comments || 'No additional instructions';
    document.querySelector('#summaryPrice').textContent = formatPrice(width * height * pricePerSquareFoot * quantity);
  };

  const showTarpStep = step => {
    currentTarpStep = step;
    tarpSteps.forEach((element, index) => {
      element.hidden = index !== step;
    });
    tarpPreview.hidden = step === 2;
    tarpInspiration.hidden = step !== 0;
    tarpOrder.classList.toggle('tarp-order--review', step === 2);
    tarpStepCount.textContent = `STEP ${step + 1} OF ${tarpSteps.length}`;
    document.querySelector('#tarpProgress').style.width = `${((step + 1) / tarpSteps.length) * 100}%`;
    tarpPrevious.textContent = step === 0 ? 'All services' : 'Back';
    tarpNext.hidden = step === tarpSteps.length - 1;
    tarpError.hidden = true;
  };

  const leaveTarp = () => {
    const confirmed = window.confirm('Are you sure you want to return to the services page? Your changes will not be saved.');
    if (confirmed) {
      window.location.href = tarpBackLink.href;
    }
  };

  tarpBackLink.addEventListener('click', event => {
    event.preventDefault();
    leaveTarp();
  });

  tarpPrevious.addEventListener('click', () => {
    if (currentTarpStep === 0) {
      leaveTarp();
      return;
    }
    showTarpStep(currentTarpStep - 1);
  });

  tarpNext.addEventListener('click', () => {
    if (currentTarpStep === 0 && (!hasValidTarpDimensions() || !hasValidTarpQuantity())) {
      tarpError.textContent = 'Enter a valid width and height from 0.1 ft to 6 ft, and a whole-number quantity from 1 to 100.';
      tarpError.hidden = false;
      return;
    }

    if (currentTarpStep === 1) {
      const error = getTarpFileError();
      if (error) {
        tarpError.textContent = error;
        tarpError.hidden = false;
        return;
      }
      fillTarpSummary();
    }

    showTarpStep(currentTarpStep + 1);
  });

  tarpFile.addEventListener('change', () => {
    const error = getTarpFileError();
    tarpError.hidden = true;
    if (error && tarpFile.files.length) {
      tarpFile.value = '';
      clearTarpDesignPreview();
      updateTarpPreview();
      tarpFileStatus.textContent = error;
      return;
    }
    tarpFileStatus.textContent = tarpFile.files.length
      ? `${tarpFile.files[0].name} selected. Your file stays on this device.`
      : 'PNG or JPG/JPEG only. Your file stays on this device.';
    showTarpDesignPreview(tarpFile.files[0] || null);
  });

  tarpWidth.addEventListener('input', updateTarpPreview);
  tarpHeight.addEventListener('input', updateTarpPreview);
  tarpQuantity.addEventListener('input', updateTarpPreview);
  window.addEventListener('pagehide', clearTarpDesignPreview, { once: true });
  updateTarpPreview();
}
