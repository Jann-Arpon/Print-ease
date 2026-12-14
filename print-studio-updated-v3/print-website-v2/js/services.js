const serviceSearch = document.querySelector('#serviceSearch');
const serviceCategoryFilter = document.querySelector('#serviceCategoryFilter');

if (serviceSearch && serviceCategoryFilter) {
  const serviceCards = [...document.querySelectorAll('.category-card[data-search]')];
  const emptyMessage = document.querySelector('#serviceSearchEmpty');

  const filterServices = () => {
    const query = serviceSearch.value.trim().toLowerCase();
    const category = serviceCategoryFilter.value;
    let visibleCount = 0;

    serviceCards.forEach(card => {
      const matchesSearch = card.dataset.search.includes(query) || card.textContent.toLowerCase().includes(query);
      const matchesCategory = category === 'all' || card.dataset.category === category;
      const matches = matchesSearch && matchesCategory;
      card.hidden = !matches;
      visibleCount += matches ? 1 : 0;
    });

    emptyMessage.hidden = visibleCount > 0;
  };

  serviceSearch.addEventListener('input', filterServices);
  serviceCategoryFilter.addEventListener('change', filterServices);
}