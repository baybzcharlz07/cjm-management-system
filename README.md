# CJM Management System

Private, local prototype for the shared car rental team. The browser uses a versioned JSON API for sign-in, plate availability and booking actions. Booking data persists in SQLite.

## Run locally

From this folder, run `python3 server.py` with Python 3.9 or later. Open [CJM Management System](http://127.0.0.1:8765). Sign in as `fleet` with password `fleet-demo`. Set `FLEET_USER` and `FLEET_PASSWORD` before launch to override the demo credentials.

The server binds to loopback. To use a fresh sample database, stop the server and restart with `python3 server.py --db .data/another-demo.sqlite3`. The interface displays dates in the browser's local timezone. Open the three-line **Main menu** for **Add car**, **Manage operators**, **Monthly history**, and **Sign out**. The alert bell shows the number of unread alerts.

## Try a booking

After sign-in, the **Fleet** section shows plates, models, owners and current availability. A fresh sample database includes a returned Mitsubishi booking.

1. Select **Reserve booking**. Use the prefilled dates, choose **Toyota Vios**, then an available plate and **Ana Reyes** under **Booked by**. Enter a sample rental total of **1500.00** and down payment received of **300.00**. The form shows **₱500.00 required** and **₱1,200.00 remaining**. Save to see the partial down payment on the booking.
2. On the booking card, select **View details → Release car**. The **Released by** dropdown starts blank. Choose **Marco Cruz** and confirm. Verify both names appear independently in the details.
3. From the details, select **Mark returned**, choose an operator and confirm. The summary shows **Returned**, and the details show both original names plus the return operator and time.
4. Open another reservation for the same time window to confirm the returned plate can be selected again. For an overlap check, try the same window before returning the first booking. The plate is disabled for that window, and the API rejects a stale overlapping save.

## Find cars and cancel a reservation

- **Search fleet and bookings** accepts a full or partial plate or model, such as `ABC1234` or `Vios`. In **Reserve booking**, set the dates and choose a model to see all plates available for those dates. Unavailable plates are visible in the dropdown with their availability status.
- Open **View details → Cancel reservation** on a booking that is still reserved. Choose **Yes, the fee was paid**, select **Cancelled by**, and confirm. Choosing **No** keeps the reservation active. The cancelled booking stays in monthly history with the operator, time, and manual confirmation of fee payment. Subject to any other hold, the plate opens for reservations again.

## Try a pickup and resolve its conflict

1. Create a reservation and leave it reserved. Open the car's **⋯** menu and select **Pause rentals**. Choose the reason and person taking it, pick **Recorded by**, and use a window that overlaps the reservation. An empty expected return keeps the hold open until you record the return.
2. Select **Review affected bookings**, verify that the reservation appears and then select **Confirm pause**. The reservation stays active and shows **Needs Attention**. New reservations within the hold are blocked.
3. Open the **Alerts** bell and select **Mark read**. A second browser profile signed in to the same team account still sees the alert as unread. Read status follows the browser profile and is reset if its site storage is cleared.
4. From the affected booking, select **View details → Resolve conflict**. Choose another available plate or update the dates, select **Resolved by** and save. The original booking remains on record with its updated assignment and an audit entry for the change.
5. When the vehicle is back, select the red **!** beside its status, then **Resume rentals**. Choose **Returned by** and save to record the actual return and end the hold. Open **Monthly history** or **⋯ → Rental history** on the vehicle card to review bookings, handovers, pauses, returns and conflict resolutions. Filter by month, plate and operator.

The local sample rule is a fixed ₱500 down payment capped at the rental total when known. It permits unpaid reservations without expiry. Released rentals display **Due soon** in the last two hours and **Overdue** after the expected return, and stay **Out** until returned.

## Manage cars and operators

- Select **Main menu → Add car**. Enter make, model, and a unique plate. Enter year, color, and the SYNOTRACK GPS link when known. Choose **Company-owned** or an owner, or use **Add new owner** to add the name to both the owner dropdown and **Manage operators**. An existing operator with the same name keeps their current status and cars. Use **Edit car** on a fleet card to update details. A plate correction updates the plate shown on that vehicle's existing bookings.
- The **⋯** menu on each car card contains **Edit car**, **Pause rentals**, **Rental history**, the GPS link when available, and **Remove car**. To remove a car, choose **Removed by** and confirm. Removing a car hides it from active fleet and booking choices. Its records remain available in **Monthly history**. Finish its current or upcoming reservations, outstanding return and open rental pause before removal. To bring the same plate back, open **Removed cars** and select **Restore car**.
- Select **Manage operators** to add an operator with their first car. On an existing operator, open **Options** to add another car, deactivate, or reactivate them. Each car's make, model, plate, and color appears under the operator's name. Deactivated names stay on historical bookings and disappear from the action dropdowns.
- A car added under **Manage operators** is saved directly to the fleet with that operator as its owner. It appears in fleet searches and follows the same availability and reservation rules. A car added from **Fleet** appears under the matching operator when you select that owner. Edits, owner changes, removals, and restorations use the same vehicle record.

## API

All requests that carry a body use JSON. Browser sessions use an HTTP-only cookie. A native client can read the token from the login response and send it in `Authorization: Bearer <token>`. Timestamps in request bodies are ISO 8601 with UTC offset. Dashboard timestamps are Unix seconds.

| Request | Body or result |
| --- | --- |
| `POST /api/v1/login` | `username`, `password`; establishes a 12-hour session |
| `POST /api/v1/logout` | Empty JSON object; revokes the session |
| `GET /api/v1/dashboard` | Vehicles, operators, bookings, pauses, resolutions and current server time. Monetary fields are integer centavos. |
| `POST /api/v1/vehicles` | `make`, `model`, `plate`, `owner`, optional `year` (four-digit string), `color`, and `gps_url`; include `original_plate` to edit |
| `POST /api/v1/vehicles/remove` | `plate`, `removed_by`; removes the car from active booking choices |
| `POST /api/v1/vehicles/restore` | `plate`; restores the car to the active fleet |
| `POST /api/v1/owners` | `name`; adds an active operator if the name is new to the team |
| `POST /api/v1/operators` | `name`, `car_make`, `car_model`, `car_plate`, `car_color` |
| `POST /api/v1/operators/cars` | Existing operator `name`, `car_make`, `car_model`, `car_plate`, `car_color`; adds a fleet vehicle with that operator as owner |
| `POST /api/v1/operators/status` | `name`, `active` (boolean) |
| `POST /api/v1/availability` | `pickup`, `due`, optional `exclude` booking ID for replacement previews; returns availability by plate |
| `POST /api/v1/bookings` | `pickup`, `due`, `plate`, `booked_by`, optional decimal strings `rental_total` and `dp_received`; returns booking ID |
| `POST /api/v1/bookings/{id}/release` | `released_by` |
| `POST /api/v1/bookings/{id}/return` | `returned_by` |
| `POST /api/v1/bookings/{id}/cancel` | `cancellation_fee_paid` (must be boolean true), `cancelled_by`; cancels an unreleased reservation |
| `POST /api/v1/bookings/{id}/resolve` | `plate`, `pickup`, `due`, `changed_by`; moves an unreleased booking that needs attention |
| `POST /api/v1/pauses/preview` | `plate`, `reason`, `taken_by`, `pickup`, optional `due`, `entered_by`; returns affected bookings and a `reviewed` snapshot |
| `POST /api/v1/pauses` | Preview fields plus `reviewed`; rejects if affected bookings changed since review |
| `POST /api/v1/pauses/{id}/resume` | `returned_by`; records the actual return and closes the hold |
| `GET /api/v1/alerts` | Requires `X-Fleet-Device` header; returns shared alerts and this browser's read state |
| `POST /api/v1/alerts/read` | Same device header and alert `id` |

Reservations use half-open time windows. An overdue released vehicle blocks new reservations until it returns. A vehicle can have only one open release. Early release uses the same overlap and pause rules as booking. Operators are self-reported under the shared login.

## Hostinger deployment plan

For a PHP/MySQL deployment, see [Deploy CJM on Hostinger Web Hosting](hosting/README.md).

Confirm the account's supported application runtime, database and HTTPS, then choose a domain or subdomain. If the plan supports the Python backend with persistent storage, run it behind a production HTTPS service. If the plan provides PHP and MySQL, port the API while retaining its request and response formats. Preserve the overlap and pickup checks inside transactions that lock the relevant vehicle row before reading and writing availability. Run the same overlap, pause, alert and attribution tests against the hosted database.

Before inviting operators, remove sample data and credentials, configure secrets, add login rate limits and HTTPS session cookies, and set up backups and release access through a private Git repository.

## Backlog

- **Individual accounts.** Consider individual accounts if per-person authentication becomes necessary.
- **Payments and hold policy.** Confirm the production down-payment formula and unpaid hold and expiry policies. Add post-booking payment entries with date and reference.
- **Push delivery.** Test browser and phone push on the team's devices.
- **Additional booking tools.** Renter name and phone, general edit/reschedule with availability rechecks and historical attribution, maintenance blocks, plate calendar, Excel or CSV export, reminders, and handover mileage, fuel and condition records.
- **Hosting.** Verify the existing Hostinger plan, confirm the domain, and deploy using the plan above.
- **GPS integration.** Evaluate compatible direct SYNOTRACK ST-901 integration for latest location and last update time.
- **Private Git and client distribution.** Set up a private Git repository for source and releases. Consider a home-screen installable web app. Reuse the API from a future private Android app and automate signed APK releases with a stable application ID and key and increasing version codes. Distribute through restricted downloads for approved team members. Add an update prompt and consider Managed Google Play for centrally managed installs.
