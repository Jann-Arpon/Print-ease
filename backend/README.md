# Print-ease checkout and staff API

The backend keeps database and Cloudinary credentials out of the browser. It
creates guest checkout orders as `Pending`; an authenticated admin can accept
an order into the production `Queue`. Checkout is disabled until Cloudinary is
configured and an active admin account exists in MongoDB, so files are stored
and staff can review new orders.

## Run locally

1. Install Node.js 20 or newer.
2. From this directory, install dependencies with `npm install`.
3. Set `MONGODB_URI` and `MONGODB_DATABASE` in `.env`. Keep `.env` private and
   never commit or share it.
4. Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` in `.env`, then run
   `npm run admin:create` to create the initial MongoDB admin account. The
   password is stored as a salted hash in `AdminUsers`; remove both variables
   from `.env` after the command succeeds. To add another admin, set new
   values and run the command again.
5. Add your Cloudinary cloud name, API key, and API secret to `.env`.
6. Run `npm run seed:catalog` to add print and retail catalog entries. Missing
   retail inventory records start at zero stock; set their actual quantities in
   the admin Inventory tab before starting production for those items.
7. Run `npm run dev` and open `http://localhost:3000/cart.html` or
   `http://localhost:3000/login.html`.

## Deploy to Render

The repository-root `render.yaml` defines a Node web service that builds and
starts the backend from `backend/` and auto-deploys commits from `vince-work`.
Create a Blueprint in Render from this repository and keep the repository root
as the service root directory; the backend serves the website from a sibling
folder, so setting the root directory to `backend` would omit those files.

When prompted, provide `MONGODB_URI` and the three Cloudinary values. The
Blueprint sets `MONGODB_DATABASE` to `PrintEase`, generates a stable
`SESSION_SECRET`, and sets `NODE_ENV` to `production`; Render supplies `PORT`.
Configure MongoDB Atlas network access so the Render service can connect.

After deployment, create an admin account once against the same MongoDB
database with `npm run admin:create`, providing `ADMIN_USERNAME` and
`ADMIN_PASSWORD` temporarily. Run `npm run seed:catalog` once as well to add
the print and retail catalog entries. These commands can be run from the
backend directory using the production database credentials; remove the
temporary admin credentials afterward. Checkout requires both Cloudinary and an
active admin account.

`/api/health` confirms MongoDB connectivity. Each upload is limited to 20 MB,
with a 50 MB combined limit per order.
Checkout saves `Pending` orders with `Unpaid` payment status; accepting an
order changes its status to `Queued`, records the approving admin's `AdminUsers`
ID in `StaffID`, and creates a `Waiting` queue entry. Orders store customer name
and phone snapshots as well as their `UserID` reference.
Checkout only accepts online payment by `GCash` / InstaPay QR. New orders
default to this method; in-person payment choices are rejected.
New orders receive sequential order numbers such as `PE-01` and `PE-02`; existing
order numbers are preserved.
Each new order also receives a private tracking link shown after checkout. The
link reveals only the order number and current status, and refreshes automatically
while open. The browser saves new tracking links in the cart's My orders section
on that device and site only; clearing site data or switching browsers loses
those saved links. Keep them private; the backend stores only a hash of each
random token.
Customers can cancel orders from their private tracking link while the order is
Pending or Queued. Cancelling a queued order also removes it from the production
queue. Cancellation is no longer available once production starts; customer
cancellations remain visible in the admin panel's Customer cancelled tab.
Older orders created before tracking was added do not have tracking links.
From the production queue, staff can advance orders through `Processing`,
`Ready for Pickup`, and `Completed`. The order and queue status updates are
saved together in a MongoDB transaction.
The admin panel's Inventory tab reads `InventoryItem` records and lets staff
add, edit, or remove items. Stock quantity and reorder level must be
non-negative whole numbers for every category, matching the integer-only
MongoDB `InventoryItem` validator. Tarp usage rounds each order line's total
area up to the next whole square foot. Each successful add or edit updates
`LastUpdated`.
The separate Ink tab reads and updates four CMYK stock items from the same
`InventoryItem` collection; it does not create a separate collection. Add
`Black Ink (mL)`, `Cyan Ink (mL)`, `Magenta Ink (mL)`, and `Yellow Ink (mL)`,
each in category `Ink`. Starting production deducts paper sheets, T-shirt
blanks, standard blank mugs, tarp square footage, and 1 mL of each ink color per
printed sheet/item (4 mL total) in the same transaction as the status change.
Picture orders use `Photopaper - A4` in category `Paper`; sticker orders use
`Sticker Paper - A4` in category `Sticker Paper`; flyers and brochures use
`C2S Paper - A4` in category `Paper`. Back-to-back flyers and brochures deduct
ink for both sides. Retail merchandise uses its `InventoryID` link to deduct
the matching stationery stock. Tarp square-foot deductions are rounded up to
whole units. Mug checkout uses
the standard 8 × 3.5 in product at the catalog price and requires
`Blank Mug - Standard` in category `Mug` for production.
Inventory uses these exact ink names, the paper names in the catalog, the
`Blank T-Shirt - <type> - <size>` names, `Blank Mug - Standard` / `Mug`, and
`Tarpaulin Material (sq ft)` / `Tarpaulin`. Missing, duplicate, or insufficient
stock blocks production and reports the affected item. Enter each color's
actual amount in millilitres before starting production.
PDF designs are stored as authenticated Cloudinary assets; image designs are
stored in Cloudinary as well. Brochures accept PDFs only: one-page PDFs print
front-only, while PDFs with two or more pages print only pages 1 and 2
back-to-back. Additional brochure pages are removed before the PDF is stored.
Flyers retain their explicit print-side selection. The admin order panel opens
PDFs through a session-protected route that issues a short-lived signed
download URL; do not change PDF customer files to public delivery. New retail
inventory records created by `npm run seed:catalog` start at zero so staff can
enter verified stock counts rather than assuming quantities.
Rejecting a pending order uses the existing `Cancelled` database status with
rejection metadata, and appears as `Rejected` in the admin panel. This avoids
requiring extra MongoDB validator privileges. Permanently deleting an order removes its database records,
queue entry, and guest customer when no other orders reference them. Uploaded
Cloudinary files are deleted too; any Cloudinary cleanup failures are reported
in the admin panel.

The local session secret is generated at startup if `SESSION_SECRET` is blank,
which signs out admins after a server restart. Set a stable random secret in
production and serve the app over HTTPS.

On paper, picture, sticker, flyer, brochure, tarp, T-shirt, and mug order pages,
`Print Now` opens direct checkout for that single design; `Add To Cart` keeps
the multi-item cart flow. Uploaded designs are sent to Cloudinary when an order
is submitted. Both flows create orders for staff review. The checkout's QR
button displays the provided
InstaPay QR code; the order is recorded as `GCash` / `Unpaid` because the site
cannot verify payments until an API is integrated. The QR overlay's `Done`
button only closes the overlay and does not confirm or mark a payment as paid.

## Order-service modules

Order logic is split by responsibility: `order-checkout.js` validates and
prices checkout drafts, `order-persistence.js` creates orders transactionally,
and `order-management.js` handles admin order queries and status changes.
`order-service.js` re-exports these functions to keep existing imports stable.
