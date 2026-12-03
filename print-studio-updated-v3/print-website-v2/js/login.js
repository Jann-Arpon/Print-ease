const staffLoginForm = document.querySelector('#staffLoginForm');

if (staffLoginForm) {
  staffLoginForm.addEventListener('submit', async event => {
    event.preventDefault();

    const username = document.querySelector('#staffUsername').value.trim();
    const password = document.querySelector('#staffPassword').value;
    const loginError = document.querySelector('#loginError');
    const submitButton = staffLoginForm.querySelector('[type="submit"]');

    loginError.hidden = true;
    submitButton.disabled = true;

    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || 'Could not log in.');
      }
      window.location.href = 'admin.html';
    } catch (error) {
      loginError.textContent = error.message || 'Could not contact the server. Try again.';
      loginError.hidden = false;
      submitButton.disabled = false;
    }
  });
}
