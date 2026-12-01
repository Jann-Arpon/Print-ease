# Print-ease checkout and staff API

The backend keeps database and Cloudinary credentials out of the browser. It
creates guest checkout orders as `Pending`; an authenticated admin can accept
an order into the production `Queue`. Checkout is disabled until Cloudinary is
configured and admin credentials are set, so files are stored and staff can
review new orders.

## Run locally

1. Install Node.js 20 or newer.
2. From this directory, install dependencies with `npm install`.
3. Set `MONGODB_URI` and `MONGODB_DATABASE` in `.env`. Keep `.env` private and
   never commit or share it.
4. Set both `ADMIN_USERNAME` and `ADMIN_PASSWORD` in `.env`. Credentials are
   only checked by the backend, never embedded in the site.
5. Add your Cloudinary cloud name, API key, and API secret to `.env`.
6. Run `npm run seed:catalog` once to add the custom tarpaulin price to the
   `Merchandise` collection.
7. Run `npm run dev` and open `http://localhost:3000/cart.html` or
   `http://localhost:3000/login.html`.

`/api/health` confirms MongoDB connectivity. Each upload is limited to 20 MB,
with a 50 MB combined limit per order.
Checkout saves `Pending` orders with `Pay in Person` / `Unpaid`; accepting an
order changes its status to `Queued` and creates a `Waiting` queue entry.
Rejecting a pending order uses the existing `Cancelled` database status with
rejection metadata, and appears as `Rejected` in the admin panel. This avoids
requiring extra MongoDB validator privileges. Permanently deleting an order removes its database records,
queue entry, and guest customer when no other orders reference them. Uploaded
Cloudinary files are deleted too; any Cloudinary cleanup failures are reported
in the admin panel.

The local session secret is generated at startup if `SESSION_SECRET` is blank,
which signs out admins after a server restart. Set a stable random secret in
production and serve the app over HTTPS.

On paper, tarp, and T-shirt order pages, `Print Now` opens direct checkout for
that single design; `Add To Cart` keeps the multi-item cart flow. Both create
orders for staff review with payment due in person. Online payment is not
configured; its checkout option is a disabled placeholder.
