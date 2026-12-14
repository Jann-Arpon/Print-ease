const pictureOptions = document.querySelector('#pictureOptions');

if (pictureOptions) {
  const photoPaper = document.querySelector('#photoPaper');
  const pictureLayouts = [...document.querySelectorAll('[name="pictureLayout"]')];
  const pictureFile = document.querySelector('#pictureFile');
  const pictureFileStatus = document.querySelector('#pictureFileStatus');
  const picturePreviewStatus = document.querySelector('#picturePreviewStatus');
  const picturePreviewPaper = document.querySelector('#picturePreviewPaper');
  const pictureSummaryLayout = document.querySelector('#pictureSummaryLayout');
  const pictureSummaryFile = document.querySelector('#pictureSummaryFile');
  const acceptedTypes = ['image/png', 'image/jpeg'];
  const acceptedExtensions = ['.png', '.jpg', '.jpeg'];
  let picturePreviewUrl = null;
  let pictureFileName = '';

  const layoutOptions = {
    '1x1': {
      description: '12 1 by 1 inch prints',
      photos: Array.from({ length: 12 }, () => ['1 × 1 in', ''])
    },
    '2x2': {
      description: '6 2 by 2 inch prints',
      photos: Array.from({ length: 6 }, () => ['2 × 2 in', ''])
    },
    mixed: {
      description: '5 2 by 2 inch prints and 4 1 by 1 inch prints',
      photos: [
        ['2 × 2 in', 'picture-preview-photo--large picture-preview-photo--top-left'],
        ['2 × 2 in', 'picture-preview-photo--large picture-preview-photo--top-right'],
        ['1 × 1 in', 'picture-preview-photo--small-one'],
        ['1 × 1 in', 'picture-preview-photo--small-two'],
        ['1 × 1 in', 'picture-preview-photo--small-three'],
        ['1 × 1 in', 'picture-preview-photo--small-four'],
        ['2 × 2 in', 'picture-preview-photo--large picture-preview-photo--middle-right'],
        ['2 × 2 in', 'picture-preview-photo--large picture-preview-photo--bottom-left'],
        ['2 × 2 in', 'picture-preview-photo--large picture-preview-photo--bottom-right']
      ]
    }
  };

  const selectedLayout = () => pictureLayouts.find(input => input.checked)?.value || '';

  const clearPicturePreviewUrl = () => {
    if (picturePreviewUrl) {
      URL.revokeObjectURL(picturePreviewUrl);
      picturePreviewUrl = null;
    }
  };

  const renderPicturePreview = () => {
    const layout = layoutOptions[selectedLayout()];
    pictureSummaryLayout.textContent = layout?.description || 'Choose a photo layout';
    pictureSummaryFile.textContent = pictureFileName || 'Not selected';
    if (!layout) {
      picturePreviewPaper.hidden = true;
      picturePreviewStatus.textContent = 'Choose a photo size and upload a picture to preview the print layout.';
      return;
    }

    picturePreviewPaper.dataset.layout = selectedLayout();
    picturePreviewPaper.replaceChildren();
    layout.photos.forEach(([size, classNames]) => {
      const photo = document.createElement('div');
      photo.className = `picture-preview-photo ${classNames}`.trim();
      photo.setAttribute('aria-hidden', 'true');
      if (picturePreviewUrl) {
        const image = document.createElement('img');
        image.src = picturePreviewUrl;
        image.alt = '';
        photo.append(image);
      } else {
        photo.textContent = size;
      }
      picturePreviewPaper.append(photo);
    });

    picturePreviewPaper.setAttribute(
      'aria-label',
      `Print layout preview: ${layout.description}${pictureFileName ? ` using ${pictureFileName}` : ''}.`
    );
    picturePreviewPaper.hidden = false;
    picturePreviewStatus.textContent = picturePreviewUrl
      ? `Previewing ${pictureFileName}: ${layout.description}.`
      : `Selected layout: ${layout.description}. Upload a picture to preview it.`;
  };

  photoPaper.addEventListener('change', () => {
    if (!photoPaper.checked) {
      return;
    }
    pictureOptions.hidden = false;
    if (!selectedLayout()) {
      pictureLayouts[0].checked = true;
    }
    renderPicturePreview();
  });

  pictureLayouts.forEach(input => {
    input.addEventListener('change', renderPicturePreview);
  });

  pictureFile.addEventListener('change', () => {
    clearPicturePreviewUrl();
    pictureFileName = '';
    const file = pictureFile.files[0];
    if (!file) {
      pictureFileStatus.textContent = 'PNG or JPG/JPEG. Your picture is kept in this browser until you submit the order.';
      renderPicturePreview();
      return;
    }

    const fileName = file.name.toLowerCase();
    const hasAcceptedExtension = acceptedExtensions.some(extension => fileName.endsWith(extension));
    if (!acceptedTypes.includes(file.type) && !(file.type === '' && hasAcceptedExtension)) {
      pictureFile.value = '';
      pictureFileStatus.textContent = 'That file type is not supported. Choose a PNG or JPG/JPEG image.';
      renderPicturePreview();
      return;
    }

    try {
      picturePreviewUrl = URL.createObjectURL(file);
    } catch (error) {
      console.error('Could not create the picture print preview.', error);
      pictureFileStatus.textContent = 'The picture was selected, but its preview could not be displayed.';
      renderPicturePreview();
      return;
    }

    pictureFileName = file.name;
    pictureFileStatus.textContent = `${file.name} selected. It will be uploaded securely when you submit the order.`;
    renderPicturePreview();
  });

  window.addEventListener('pagehide', clearPicturePreviewUrl, { once: true });
}
