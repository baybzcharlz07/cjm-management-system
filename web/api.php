<?php
declare(strict_types=1);

final class ApiError extends RuntimeException {}

function requireApi(bool $condition, int $status, string $message): void
{
    if (!$condition) {
        throw new ApiError($message, $status);
    }
}

function query(PDO $db, string $sql, array $values = []): PDOStatement
{
    $statement = $db->prepare($sql);
    $statement->execute($values);
    return $statement;
}

function one(PDO $db, string $sql, array $values = []): ?array
{
    return query($db, $sql, $values)->fetch() ?: null;
}

function rows(PDO $db, string $sql, array $values = []): array
{
    return query($db, $sql, $values)->fetchAll();
}

function field(array $data, string $key, string $label, int $limit = 80, bool $optional = false): string
{
    $value = $data[$key] ?? '';
    $text = is_string($value) ? trim(preg_replace('/\s+/u', ' ', $value)) : '';
    requireApi(is_string($value) && mb_strlen($text) <= $limit && ($optional || $text !== ''),
        400, "Enter a valid $label (up to $limit characters).");
    return $text;
}

function operator(PDO $db, array $data, string $key, string $label): string
{
    $name = $data[$key] ?? null;
    requireApi(is_string($name) && one($db, 'SELECT name FROM operators WHERE name = ? AND active = 1', [$name]) !== null,
        400, "Select $label from the operator list.");
    return $name;
}

function nameKey(string $name): string
{
    return mb_convert_case(trim(preg_replace('/\s+/u', ' ', $name)), MB_CASE_FOLD, 'UTF-8');
}

function operatorExists(PDO $db, string $name): bool
{
    foreach (rows($db, 'SELECT name FROM operators') as $row) {
        if (nameKey($row['name']) === nameKey($name)) return true;
    }
    return false;
}

function dateValue(mixed $value): int
{
    requireApi(is_string($value) && preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/D', $value) === 1,
        400, 'Provide valid pickup and return dates with time zones.');
    try {
        $date = new DateTimeImmutable($value);
        $errors = DateTimeImmutable::getLastErrors();
        requireApi($errors === false || ($errors['warning_count'] === 0 && $errors['error_count'] === 0),
            400, 'Provide a valid date.');
        return $date->getTimestamp();
    } catch (Exception $error) {
        throw new ApiError('Provide valid pickup and return dates with time zones.', 400);
    }
}

function period(array $data): array
{
    $start = dateValue($data['pickup'] ?? null);
    $end = dateValue($data['due'] ?? null);
    requireApi($end > $start, 400, 'Planned return must be after planned pickup.');
    return [$start, $end];
}

function money(array $data, string $key, string $label, bool $optional = false): ?int
{
    $value = $data[$key] ?? ($optional ? '' : '0');
    if ($optional && $value === '') return null;
    requireApi(is_string($value) && preg_match('/^\d{1,7}(?:\.\d{1,2})?$/D', $value) === 1,
        400, "Enter a valid $label with up to two decimal places.");
    $parts = explode('.', $value);
    return 100 * (int)$parts[0] + (int)str_pad($parts[1] ?? '', 2, '0');
}

function saveVehicle(PDO $db, array $data, int $now): int
{
    $plate = strtoupper(field($data, 'plate', 'plate number', 24));
    requireApi(preg_match('/^[A-Z0-9]+(?:[ -][A-Z0-9]+)*$/D', $plate) === 1, 400,
        'Use letters and numbers, with spaces or hyphens between groups.');
    $original = field($data, 'original_plate', 'original plate', 24, true);
    requireApi(!one($db, "SELECT plate FROM vehicles WHERE plate <> ?
        AND REPLACE(REPLACE(UPPER(plate), ' ', ''), '-', '') = ?", [$original, str_replace([' ', '-'], '', $plate)]),
        409, 'A vehicle already uses that plate.');
    $make = field($data, 'make', 'make');
    $model = field($data, 'model', 'model');
    $year = field($data, 'year', 'year', 4, true);
    requireApi($year === '' || (ctype_digit($year) && (int)$year >= 1886 && (int)$year <= (int)date('Y') + 1),
        400, 'Enter a valid model year.');
    $owner = field($data, 'owner', 'vehicle owner');
    if ($owner !== 'Company-owned') {
        $match = one($db, 'SELECT name FROM owners WHERE name = ?', [$owner]);
        requireApi($match !== null, 400, 'Select an owner from the list.');
        $owner = $match['name'];
    }
    $gps = field($data, 'gps_url', 'GPS link', 2048, true);
    $url = $gps !== '' ? parse_url($gps) : [];
    requireApi($gps === '' || (filter_var($gps, FILTER_VALIDATE_URL) && !empty($url['host'])
        && in_array($url['scheme'] ?? '', ['http', 'https'], true)), 400, 'Enter an HTTP or HTTPS GPS link.');
    $color = array_key_exists('color', $data) ? field($data, 'color', 'car color', 80, true) : null;
    $values = [$plate, $make, $model, $year === '' ? null : (int)$year, $owner, $gps, $color];
    if ($original === '') {
        $actor = operator($db, $data, 'added_by', 'Added by');
        query($db, 'INSERT INTO vehicles (plate, make, model, year, owner, gps_url, color) VALUES (?,?,?,?,?,?,?)', $values);
        recordActivity($db, $plate, 'Added', $actor, $now);
        return 201;
    }
    requireApi(one($db, 'SELECT plate FROM vehicles WHERE plate = ? AND removed_at IS NULL', [$original]) !== null,
        404, 'Vehicle not found.');
    query($db, 'UPDATE vehicles SET plate=?, make=?, model=?, year=?, owner=?, gps_url=?, color=COALESCE(?, color) WHERE plate=?',
        [...$values, $original]);
    return 200;
}

function addOperatorCar(PDO $db, string $name, array $data, int $now): void
{
    requireApi(nameKey($name) !== 'company-owned', 400, "Use a person's name for the operator.");
    $vehicle = [
        'make' => field($data, 'car_make', 'car make'),
        'model' => field($data, 'car_model', 'car model'),
        'plate' => field($data, 'car_plate', 'plate number', 24),
        'color' => field($data, 'car_color', 'car color'),
        'owner' => $name,
        'added_by' => $data['added_by'] ?? null,
    ];
    query($db, 'INSERT IGNORE INTO owners (name) VALUES (?)', [$name]);
    saveVehicle($db, $vehicle, $now);
}

function recordActivity(PDO $db, string $plate, string $action, string $name, int $now): void
{
    query($db, 'INSERT INTO vehicle_activity (plate, action, operator_name, happened_at) VALUES (?,?,?,?)',
        [$plate, $action, $name, $now]);
}

function changeVehicleStatus(PDO $db, array $data, int $now, bool $removing): void
{
    $plate = field($data, 'plate', 'plate number', 24);
    $car = one($db, 'SELECT removed_at FROM vehicles WHERE plate = ?', [$plate]);
    requireApi($car !== null, 404, 'Vehicle not found.');
    requireApi($removing !== ($car['removed_at'] !== null), 409, $removing ? 'This car is already removed.' : 'This car is already active.');
    if ($removing) {
        $name = operator($db, $data, 'removed_by', 'Removed by');
        requireApi(!one($db, 'SELECT id FROM bookings WHERE plate=? AND returned_at IS NULL AND cancelled_at IS NULL
            AND (released_at IS NOT NULL OR due>?) LIMIT 1', [$plate, $now]), 409,
            'Cancel upcoming or current reservations and record any outstanding return before removing this car.');
        requireApi(!one($db, 'SELECT id FROM pauses WHERE plate=? AND resumed_at IS NULL LIMIT 1', [$plate]), 409,
            'Close the rental pause before removing this car.');
        query($db, 'UPDATE vehicles SET removed_at=?, removed_by=? WHERE plate=?', [$now, $name, $plate]);
    } else {
        $name = operator($db, $data, 'restored_by', 'Restored by');
        query($db, 'UPDATE vehicles SET removed_at=NULL, removed_by=NULL WHERE plate=?', [$plate]);
    }
    recordActivity($db, $plate, $removing ? 'Removed' : 'Restored', $name, $now);
}

function vehicleFor(PDO $db, array $data): array
{
    $car = one($db, 'SELECT * FROM vehicles WHERE plate=? AND removed_at IS NULL',
        [field($data, 'plate', 'plate number', 24)]);
    requireApi($car !== null, 400, 'Select a vehicle by plate.');
    return $car;
}

function pauseConflict(PDO $db, string $plate, int $start, int $end, int $now): ?array
{
    return one($db, 'SELECT due, (due IS NULL OR due <= ?) AS open_ended
        FROM pauses WHERE plate=? AND resumed_at IS NULL AND pickup < ?
        AND (due > ? OR due IS NULL OR due <= ?) ORDER BY open_ended DESC, due DESC LIMIT 1',
        [$now, $plate, $end, $start, $now]);
}

function availability(PDO $db, string $plate, int $start, int $end, int $now, int $exclude = 0): array
{
    $booking = one($db, 'SELECT due, (released_at IS NOT NULL AND due <= ?) AS overdue FROM bookings
        WHERE plate=? AND id<>? AND returned_at IS NULL AND cancelled_at IS NULL
        AND COALESCE(released_at,pickup) < ? AND (due > ? OR (released_at IS NOT NULL AND due <= ?))
        ORDER BY overdue DESC,due DESC LIMIT 1', [$now, $plate, $exclude, $end, $start, $now]);
    $pause = pauseConflict($db, $plate, $start, $end, $now);
    $ends = array_filter([$booking['due'] ?? null, $pause['due'] ?? null], static fn($due) => $due !== null);
    return ['available' => !$booking && !$pause,
        'expected_after' => ($booking['overdue'] ?? false) || ($pause['open_ended'] ?? false) || !$ends ? null : max($ends),
        'reason' => $pause ? 'pause' : ($booking ? 'booking' : null)];
}

function pauseBooking(PDO $db, array $data, int $now, bool $preview): array
{
    $car = vehicleFor($db, $data);
    $reason = $data['reason'] ?? '';
    requireApi(in_array($reason, ['Taken by Owner', 'Taken by Operator'], true), 400, 'Select a pickup reason.');
    $person = field($data, 'taken_by', 'person taking the car');
    $start = dateValue($data['pickup'] ?? null);
    $end = empty($data['due']) ? null : dateValue($data['due']);
    requireApi($end === null || ($end > $start && $end > $now), 400, 'Expected return must be after pickup and in the future.');
    requireApi(!pauseConflict($db, $car['plate'], $start, $end ?? PHP_INT_MAX, $now), 409,
        'An existing rental pause overlaps this window.');
    $affected = rows($db, 'SELECT id,pickup,due,booked_by,released_at FROM bookings WHERE plate=?
        AND returned_at IS NULL AND cancelled_at IS NULL AND COALESCE(released_at,pickup) < ?
        AND (due > ? OR (released_at IS NOT NULL AND due <= ?)) ORDER BY id',
        [$car['plate'], $end ?? PHP_INT_MAX, $start, $now]);
    $by = operator($db, $data, 'entered_by', 'Recorded by');
    $reviewed = array_map(static fn($row) => [$row['id'], $row['pickup'], $row['due'], $row['released_at']], $affected);
    if ($preview) return [200, ['affected' => $affected, 'reviewed' => $reviewed]];
    requireApi(($data['reviewed'] ?? null) === $reviewed, 409, 'The affected bookings changed. Review the pickup again.');
    query($db, 'INSERT INTO pauses (plate,model,owner,reason,taken_by,pickup,due,entered_by,entered_at) VALUES (?,?,?,?,?,?,?,?,?)',
        [$car['plate'], trim(($car['make'] ?? '') . ' ' . $car['model']), $car['owner'], $reason, $person, $start, $end, $by, $now]);
    $id = (int)$db->lastInsertId();
    foreach ($affected as $row) {
        query($db, 'INSERT INTO booking_conflicts (pause_id,booking_id,pickup,due,booked_by) VALUES (?,?,?,?,?)',
            [$id, $row['id'], $row['pickup'], $row['due'], $row['booked_by']]);
    }
    return [201, ['id' => $id]];
}

function resumePause(PDO $db, string $id, array $data, int $now): void
{
    $pause = one($db, 'SELECT * FROM pauses WHERE id=?', [$id]);
    requireApi($pause && $pause['resumed_at'] === null, 409, 'This pause is no longer open.');
    if (($data['cancel_scheduled'] ?? false) === true) {
        requireApi($pause['pickup'] > $now, 409, 'The pickup time has started. Reopen the pause details to record a return.');
        $name = operator($db, $data, 'cancelled_by', 'Cancelled by');
        query($db, 'UPDATE pauses SET cancelled_by=?, resumed_at=? WHERE id=?', [$name, $now, $id]);
        query($db, 'UPDATE booking_conflicts SET resolved_at=? WHERE pause_id=? AND resolved_at IS NULL', [$now, $id]);
    } else {
        requireApi($pause['pickup'] <= $now, 409, 'The planned pickup has not started.');
        $name = operator($db, $data, 'returned_by', 'Returned by');
        query($db, 'UPDATE pauses SET returned_by=?, returned_at=?, resumed_at=? WHERE id=?', [$name, $now, $now, $id]);
    }
}

function createBooking(PDO $db, array $data, int $now): array
{
    [$start, $end] = period($data);
    requireApi($end > $now, 400, 'Planned return must be in the future.');
    $car = vehicleFor($db, $data);
    $name = operator($db, $data, 'booked_by', 'Booked by');
    requireApi(availability($db, $car['plate'], $start, $end, $now)['available'], 409,
        'That plate is unavailable for the selected period.');
    $total = money($data, 'rental_total', 'rental total', true);
    $received = money($data, 'dp_received', 'amount received');
    requireApi($total === null || $received <= $total, 400, 'Amount received cannot exceed the rental total.');
    $required = $total === null ? 50000 : min(50000, $total);
    query($db, 'INSERT INTO bookings (plate,pickup,due,booked_by,booked_at,rental_total,dp_required,dp_received,owner_at_booking)
        VALUES (?,?,?,?,?,?,?,?,?)', [$car['plate'], $start, $end, $name, $now, $total, $required, $received, $car['owner']]);
    return ['id' => (int)$db->lastInsertId()];
}

function bookingAction(PDO $db, int $id, string $action, array $data, int $now): array
{
    $booking = one($db, 'SELECT * FROM bookings WHERE id=?', [$id]);
    requireApi($booking !== null, 404, 'Booking not found.');
    requireApi($booking['cancelled_at'] === null, 409, 'This booking has already been cancelled.');
    $plate = $booking['plate'];
    switch ($action) {
        case 'cancel':
            requireApi($booking['released_at'] === null, 409, 'Only reservations that have not been released can be cancelled.');
            requireApi(($data['cancellation_fee_paid'] ?? false) === true, 400, 'Confirm that the customer has paid the cancellation fee.');
            $name = operator($db, $data, 'cancelled_by', 'Cancelled by');
            query($db, 'UPDATE bookings SET cancelled_at=?, cancelled_by=?, cancellation_fee_paid=1 WHERE id=?',
                [$now, $name, $id]);
            break;
        case 'release':
            requireApi($booking['released_at'] === null, 409, 'This booking has already been released.');
            requireApi(!one($db, 'SELECT plate FROM vehicles WHERE plate=? AND removed_at IS NOT NULL', [$plate]), 409,
                'Restore this car or assign an active car before release.');
            $name = operator($db, $data, 'released_by', 'Released by');
            $out = one($db, 'SELECT id FROM bookings WHERE plate=? AND released_at IS NOT NULL AND returned_at IS NULL LIMIT 1', [$plate]);
            $end = $booking['due'] > $now ? $booking['due'] : PHP_INT_MAX;
            requireApi(!$out && availability($db, $plate, $now, $end, $now, $id)['available'], 409,
                'The plate is out or a reservation or rental pause overlaps the release.');
            query($db, 'UPDATE bookings SET released_by=?, released_at=? WHERE id=?', [$name, $now, $id]);
            return ['id' => $id];
        case 'return':
            requireApi($booking['released_at'] !== null && $booking['returned_at'] === null, 409,
                'Only a released booking can be marked returned.');
            $name = operator($db, $data, 'returned_by', 'Returned by');
            query($db, 'UPDATE bookings SET returned_by=?, returned_at=? WHERE id=?', [$name, $now, $id]);
            break;
        case 'resolve':
            requireApi($booking['released_at'] === null && one($db, 'SELECT booking_id FROM booking_conflicts
                WHERE booking_id=? AND resolved_at IS NULL LIMIT 1', [$id]) !== null, 409,
                'Only a reserved booking that needs attention can be moved.');
            $car = vehicleFor($db, $data);
            [$start, $end] = period($data);
            $name = operator($db, $data, 'changed_by', 'Resolved by');
            requireApi($end > $now, 400, 'Planned return must be in the future.');
            requireApi(availability($db, $car['plate'], $start, $end, $now, $id)['available'], 409,
                'That plate is unavailable for the selected period.');
            query($db, 'INSERT INTO booking_resolutions (booking_id,old_plate,old_pickup,old_due,new_plate,new_pickup,new_due,changed_by,changed_at)
                VALUES (?,?,?,?,?,?,?,?,?)', [$id, $plate, $booking['pickup'], $booking['due'], $car['plate'], $start, $end, $name, $now]);
            query($db, 'UPDATE bookings SET plate=?, pickup=?, due=? WHERE id=?', [$car['plate'], $start, $end, $id]);
            break;
    }
    query($db, 'UPDATE booking_conflicts SET resolved_at=? WHERE booking_id=? AND resolved_at IS NULL', [$now, $id]);
    return ['id' => $id];
}

function dashboard(PDO $db, int $now): array
{
    $bookings = rows($db, 'SELECT b.*,v.make,v.model,v.owner AS current_owner,v.removed_at AS vehicle_removed_at,
        EXISTS (SELECT 1 FROM booking_conflicts c WHERE c.booking_id=b.id AND c.resolved_at IS NULL) AS needs_attention
        FROM bookings b JOIN vehicles v USING (plate) ORDER BY b.id DESC');
    $vehicles = rows($db, "SELECT v.*, CASE
        WHEN EXISTS (SELECT 1 FROM bookings b WHERE b.plate=v.plate AND b.released_at IS NOT NULL AND b.returned_at IS NULL) THEN 'Out'
        WHEN EXISTS (SELECT 1 FROM pauses p WHERE p.plate=v.plate AND p.resumed_at IS NULL AND p.pickup<=?) THEN 'Rentals paused'
        WHEN EXISTS (SELECT 1 FROM bookings b WHERE b.plate=v.plate AND b.returned_at IS NULL AND b.cancelled_at IS NULL
             AND b.pickup<=? AND b.due>?) THEN 'Reserved'
        ELSE 'Available now' END AS status
        FROM vehicles v WHERE v.removed_at IS NULL ORDER BY v.model,v.plate", [$now, $now, $now]);
    $grouped = [];
    foreach ($vehicles as $car) {
        $grouped[nameKey($car['owner'])][] = [
            'make' => $car['make'], 'model' => $car['model'], 'plate' => $car['plate'], 'color' => $car['color'], 'in_fleet' => true,
        ];
    }
    $team = rows($db, 'SELECT name,active FROM operators ORDER BY name');
    foreach ($team as &$person) {
        $key = nameKey($person['name']);
        $cars = $key === 'company-owned' ? [] : ($grouped[$key] ?? []);
        usort($cars, static fn($first, $second) => strcmp($first['plate'], $second['plate']));
        $person['cars'] = $cars;
        foreach (['make', 'model', 'plate', 'color'] as $field) {
            $person['car_' . $field] = $cars[0][$field] ?? null;
        }
    }
    unset($person);
    return [
        'now' => $now,
        'bookings' => $bookings,
        'vehicles' => $vehicles,
        'vehicle_activity' => rows($db, 'SELECT plate,action,operator_name,happened_at FROM vehicle_activity ORDER BY id DESC'),
        'removed_vehicles' => rows($db, 'SELECT plate,make,model,removed_at,removed_by FROM vehicles WHERE removed_at IS NOT NULL ORDER BY plate'),
        'operators' => array_column(array_filter($team, static fn($person) => (bool)$person['active']), 'name'),
        'team' => $team,
        'owners' => array_column(rows($db, 'SELECT name FROM owners ORDER BY name'), 'name'),
        'pauses' => rows($db, 'SELECT * FROM pauses ORDER BY id DESC'),
        'resolutions' => rows($db, 'SELECT * FROM booking_resolutions ORDER BY id DESC'),
        'sample_dp' => 50000,
    ];
}

function deviceId(string $device): string
{
    requireApi(preg_match('/^[A-Za-z0-9_-]{16,80}$/D', $device) === 1, 400, 'Provide a device identifier.');
    return $device;
}

function alertsFor(PDO $db, string $device): array
{
    $alerts = rows($db, 'SELECT p.id,p.plate,p.model,p.taken_by,p.pickup,p.entered_at,r.read_at
        FROM pauses p LEFT JOIN alert_reads r ON r.pause_id=p.id AND r.device=?
        WHERE EXISTS (SELECT 1 FROM booking_conflicts c WHERE c.pause_id=p.id) ORDER BY p.id DESC', [deviceId($device)]);
    $conflicts = [];
    foreach (rows($db, 'SELECT * FROM booking_conflicts ORDER BY booking_id') as $row) {
        $conflicts[$row['pause_id']][] = $row;
    }
    foreach ($alerts as &$row) $row['bookings'] = $conflicts[$row['id']] ?? [];
    unset($row);
    return $alerts;
}

function dispatch(PDO $db, string $method, string $path, array $data, string $token, string $device, int $now): array
{
    if ($method === 'GET' && $path === 'dashboard') return [200, dashboard($db, $now)];
    if ($method === 'GET' && $path === 'alerts') return [200, alertsFor($db, $device)];
    requireApi($method === 'POST', 404, 'Endpoint not found.');
    switch ($path) {
        case 'logout':
            query($db, 'DELETE FROM sessions WHERE token=?', [$token]);
            return [200, (object)[], ''];
        case 'vehicles':
            return [saveVehicle($db, $data, $now), (object)[]];
        case 'vehicles/remove':
        case 'vehicles/restore':
            changeVehicleStatus($db, $data, $now, $path === 'vehicles/remove');
            break;
        case 'owners':
            $name = field($data, 'name', 'owner name');
            requireApi(nameKey($name) !== 'company-owned' && !one($db, 'SELECT name FROM owners WHERE name=?', [$name]),
                409, 'That owner already exists.');
            query($db, 'INSERT INTO owners (name) VALUES (?)', [$name]);
            if (!operatorExists($db, $name)) query($db, 'INSERT INTO operators (name) VALUES (?)', [$name]);
            return [201, ['name' => $name]];
        case 'operators':
        case 'operators/cars':
            $name = field($data, 'name', 'operator name');
            if ($path === 'operators') {
                requireApi(!operatorExists($db, $name), 409, 'That operator already exists. Reactivate them if needed.');
                requireApi(nameKey($name) !== 'company-owned', 400, "Use a person's name for the operator.");
                query($db, 'INSERT INTO operators (name) VALUES (?)', [$name]);
                if (field($data, 'car_make', 'car make', 80, true) === ''
                    && field($data, 'car_model', 'car model', 80, true) === ''
                    && field($data, 'car_plate', 'plate number', 24, true) === ''
                    && field($data, 'car_color', 'car color', 80, true) === '') {
                    return [201, (object)[]];
                }
            } else {
                requireApi(one($db, 'SELECT name FROM operators WHERE name=?', [$name]) !== null, 404, 'Operator not found.');
            }
            addOperatorCar($db, $name, $data, $now);
            return [201, (object)[]];
        case 'operators/status':
            $name = field($data, 'name', 'operator name');
            requireApi(is_bool($data['active'] ?? null), 400, 'Choose whether this operator is active.');
            requireApi(one($db, 'SELECT name FROM operators WHERE name=?', [$name]) !== null, 404, 'Operator not found.');
            query($db, 'UPDATE operators SET active=? WHERE name=?', [(int)$data['active'], $name]);
            break;
        case 'alerts/read':
            $id = $data['id'] ?? null;
            requireApi(is_int($id) && $id > 0 && one($db, 'SELECT pause_id FROM booking_conflicts WHERE pause_id=? LIMIT 1', [$id]) !== null,
                404, 'Alert not found.');
            query($db, 'INSERT IGNORE INTO alert_reads (pause_id,device,read_at) VALUES (?,?,?)', [$id, deviceId($device), $now]);
            break;
        case 'pauses/preview':
        case 'pauses':
            return pauseBooking($db, $data, $now, $path === 'pauses/preview');
        case 'availability':
            [$start, $end] = period($data);
            $exclude = $data['exclude'] ?? 0;
            requireApi(is_int($exclude) && $exclude >= 0, 400, 'Invalid booking identifier.');
            $result = [];
            foreach (rows($db, 'SELECT plate FROM vehicles WHERE removed_at IS NULL ORDER BY plate') as $car) {
                $result[$car['plate']] = availability($db, $car['plate'], $start, $end, $now, $exclude);
            }
            return [200, (object)$result];
        case 'bookings':
            return [201, createBooking($db, $data, $now)];
        default:
            if (preg_match('~^pauses/([1-9][0-9]{0,17})/resume$~D', $path, $match)) {
                resumePause($db, $match[1], $data, $now);
            } elseif (preg_match('~^bookings/([1-9][0-9]{0,17})/(release|return|resolve|cancel)$~D', $path, $match)) {
                return [200, bookingAction($db, (int)$match[1], $match[2], $data, $now)];
            } else {
                throw new ApiError('Endpoint not found.', 404);
            }
    }
    return [200, (object)[]];
}

function login(PDO $db, array $data, array $config, string $address, int $now): array
{
    $limit = one($db, 'SELECT window_start,attempts FROM login_limits WHERE address=?', [$address]);
    if ($limit && $limit['window_start'] > $now - 900 && $limit['attempts'] >= 10) {
        return [429, ['error' => 'Too many sign-in attempts. Try again in 15 minutes.']];
    }
    $username = $data['username'] ?? null;
    $password = $data['password'] ?? null;
    if (!is_string($username) || !is_string($password) || !hash_equals($config['username'], $username)
        || !password_verify($password, $config['password_hash'])) {
        if (!$limit) {
            query($db, 'INSERT INTO login_limits (address,window_start,attempts) VALUES (?,?,1)', [$address, $now]);
        } elseif ($limit['window_start'] <= $now - 900) {
            query($db, 'UPDATE login_limits SET window_start=?,attempts=1 WHERE address=?', [$now, $address]);
        } else {
            query($db, 'UPDATE login_limits SET attempts=attempts+1 WHERE address=?', [$address]);
        }
        return [401, ['error' => 'Incorrect team username or password.']];
    }
    $token = bin2hex(random_bytes(32));
    query($db, 'DELETE FROM login_limits WHERE address=? OR window_start <= ?', [$address, $now - 900]);
    query($db, 'DELETE FROM sessions WHERE expires <= ?', [$now]);
    query($db, 'INSERT INTO sessions (token,expires) VALUES (?,?)', [hash('sha256', $token), $now + 43200]);
    return [200, ['token' => $token], $token];
}

function serve(): void
{
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    $db = null;
    try {
        $configPath = getenv('CJM_CONFIG') ?: dirname(__DIR__) . '/cjm-config.php';
        requireApi(is_file($configPath), 503, 'The server setup is incomplete.');
        $config = require $configPath;
        requireApi(!empty($config['username']) && !empty($config['password_hash']), 503, 'The server setup is incomplete.');
        $siteOrigin = $config['origin'];
        $siteHost = parse_url($siteOrigin, PHP_URL_HOST);
        $sitePort = parse_url($siteOrigin, PHP_URL_PORT);
        $secure = parse_url($siteOrigin, PHP_URL_SCHEME) === 'https';
        $requestHost = $_SERVER['HTTP_HOST'] ?? '';
        requireApi($requestHost === $siteHost . ($sitePort ? ':' . $sitePort : '')
            && ($secure ? in_array($_SERVER['HTTPS'] ?? '', ['on', '1'], true)
                : in_array($siteHost, ['127.0.0.1', 'localhost'], true)),
            403, 'Use the configured app address.');
        $path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
        requireApi(is_string($path) && str_starts_with($path, '/api/v1/'), 404, 'Endpoint not found.');
        $path = substr($path, strlen('/api/v1/'));
        $method = $_SERVER['REQUEST_METHOD'];
        requireApi(in_array($method, ['GET', 'POST'], true), 405, 'Method not allowed.');
        $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
        $data = [];
        if ($method === 'POST') {
            requireApi($origin === '' || $origin === $siteOrigin, 403, 'Request origin is not allowed.');
            requireApi(strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) === 'application/json',
                415, 'Send JSON.');
            $raw = file_get_contents('php://input', false, null, 0, 8193);
            requireApi(is_string($raw) && strlen($raw) <= 8192 && str_starts_with(ltrim($raw), '{'),
                400, 'Send a JSON object.');
            $data = json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
        }
        $authorization = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
        $cookie = $_COOKIE['fleet_session'] ?? '';
        $rawToken = str_starts_with($authorization, 'Bearer ') ? substr($authorization, 7) : $cookie;
        $token = is_string($rawToken) ? hash('sha256', $rawToken) : '';
        $device = $_SERVER['HTTP_X_FLEET_DEVICE'] ?? '';
        $db = new PDO($config['dsn'], $config['db_user'], $config['db_password'], [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_STRINGIFY_FETCHES => false,
        ]);
        $db->beginTransaction();
        if ($method === 'POST' && !in_array($path, ['availability', 'pauses/preview'], true)) {
            // Serialize writes before checking bookings, so two operators cannot reserve the same car.
            requireApi(one($db, 'SELECT id FROM fleet_write_lock WHERE id=1 FOR UPDATE') !== null,
                503, 'The server setup is incomplete.');
        }
        $now = time();
        if ($method === 'POST' && $path === 'login') {
            $result = login($db, $data, $config, $_SERVER['REMOTE_ADDR'] ?? 'unknown', $now);
        } else {
            requireApi(one($db, 'SELECT expires FROM sessions WHERE token=? AND expires>?', [$token, $now]) !== null,
                401, 'Sign in with the shared team account.');
            $result = dispatch($db, $method, $path, $data, $token, $device, $now);
        }
        $db->commit();
        [$status, $body] = $result;
        if (isset($result[2])) {
            $newCookie = $result[2];
            setcookie('fleet_session', $newCookie, [
                'expires' => $now + ($newCookie === '' ? -3600 : 43200),
                'path' => '/api/v1', 'secure' => $secure, 'httponly' => true, 'samesite' => 'Strict',
            ]);
            if ($origin !== '' || isset($_SERVER['HTTP_X_FLEET_DEVICE'])) $body = (object)[];
        }
        http_response_code($status);
        echo json_encode($body, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
    } catch (Throwable $error) {
        if ($db && $db->inTransaction()) $db->rollBack();
        if ($error instanceof ApiError) {
            http_response_code($error->getCode());
            $message = $error->getMessage();
        } elseif ($error instanceof JsonException) {
            http_response_code(400);
            $message = 'Invalid JSON request.';
        } else {
            http_response_code(500);
            error_log('CJM API error ' . get_class($error) . ' at line ' . $error->getLine());
            $message = 'Something went wrong. Check the server logs.';
        }
        echo json_encode(['error' => $message]);
    }
}

if (PHP_SAPI !== 'cli' || isset($_SERVER['REQUEST_METHOD'])) serve();
