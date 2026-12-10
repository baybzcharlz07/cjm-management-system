CREATE TABLE `operators` (
  `name` VARCHAR(80) NOT NULL,
  `active` BIGINT NOT NULL DEFAULT 1,
  `car_make` VARCHAR(80),
  `car_model` VARCHAR(80),
  `car_plate` VARCHAR(24),
  `car_color` VARCHAR(80),
  PRIMARY KEY (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `owners` (
  `name` VARCHAR(80) COLLATE utf8mb4_unicode_ci NOT NULL,
  PRIMARY KEY (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `vehicles` (
  `plate` VARCHAR(24) NOT NULL,
  `model` VARCHAR(180) NOT NULL,
  `owner` VARCHAR(80) NOT NULL DEFAULT 'Company-owned',
  `make` VARCHAR(80),
  `year` BIGINT,
  `gps_url` TEXT,
  `removed_at` BIGINT,
  `removed_by` VARCHAR(80),
  `color` VARCHAR(80),
  PRIMARY KEY (`plate`),
  FOREIGN KEY (`removed_by`) REFERENCES `operators` (`name`) ON UPDATE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `operator_cars` (
  `operator_name` VARCHAR(80) NOT NULL,
  `make` VARCHAR(80) NOT NULL,
  `model` VARCHAR(180) NOT NULL,
  `plate` VARCHAR(24) NOT NULL,
  `color` VARCHAR(80) NOT NULL,
  PRIMARY KEY (`operator_name`, `plate`),
  FOREIGN KEY (`operator_name`) REFERENCES `operators` (`name`) ON UPDATE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `bookings` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `plate` VARCHAR(24) NOT NULL,
  `pickup` BIGINT NOT NULL,
  `due` BIGINT NOT NULL,
  `booked_by` VARCHAR(80) NOT NULL,
  `booked_at` BIGINT NOT NULL,
  `released_by` VARCHAR(80),
  `released_at` BIGINT,
  `returned_by` VARCHAR(80),
  `returned_at` BIGINT,
  `rental_total` BIGINT,
  `dp_required` BIGINT,
  `dp_received` BIGINT,
  `owner_at_booking` VARCHAR(80),
  `cancelled_at` BIGINT,
  `cancelled_by` VARCHAR(80),
  `cancellation_fee_paid` BIGINT,
  PRIMARY KEY (`id`),
  FOREIGN KEY (`cancelled_by`) REFERENCES `operators` (`name`) ON UPDATE NO ACTION,
  FOREIGN KEY (`returned_by`) REFERENCES `operators` (`name`) ON UPDATE NO ACTION,
  FOREIGN KEY (`released_by`) REFERENCES `operators` (`name`) ON UPDATE NO ACTION,
  FOREIGN KEY (`booked_by`) REFERENCES `operators` (`name`) ON UPDATE NO ACTION,
  FOREIGN KEY (`plate`) REFERENCES `vehicles` (`plate`) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `pauses` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `plate` VARCHAR(24) NOT NULL,
  `model` VARCHAR(180) NOT NULL,
  `owner` VARCHAR(80) NOT NULL,
  `reason` VARCHAR(80) NOT NULL,
  `taken_by` VARCHAR(80) NOT NULL,
  `pickup` BIGINT NOT NULL,
  `due` BIGINT,
  `entered_by` VARCHAR(80) NOT NULL,
  `entered_at` BIGINT NOT NULL,
  `returned_by` VARCHAR(80),
  `returned_at` BIGINT,
  `resumed_at` BIGINT,
  `cancelled_by` VARCHAR(80),
  PRIMARY KEY (`id`),
  FOREIGN KEY (`cancelled_by`) REFERENCES `operators` (`name`) ON UPDATE NO ACTION,
  FOREIGN KEY (`returned_by`) REFERENCES `operators` (`name`) ON UPDATE NO ACTION,
  FOREIGN KEY (`entered_by`) REFERENCES `operators` (`name`) ON UPDATE NO ACTION,
  FOREIGN KEY (`plate`) REFERENCES `vehicles` (`plate`) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `booking_conflicts` (
  `pause_id` BIGINT NOT NULL,
  `booking_id` BIGINT NOT NULL,
  `pickup` BIGINT NOT NULL,
  `due` BIGINT NOT NULL,
  `booked_by` VARCHAR(80) NOT NULL,
  `resolved_at` BIGINT,
  PRIMARY KEY (`pause_id`, `booking_id`),
  FOREIGN KEY (`booking_id`) REFERENCES `bookings` (`id`) ON UPDATE NO ACTION,
  FOREIGN KEY (`pause_id`) REFERENCES `pauses` (`id`) ON UPDATE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `booking_resolutions` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `booking_id` BIGINT NOT NULL,
  `old_plate` VARCHAR(24) NOT NULL,
  `old_pickup` BIGINT NOT NULL,
  `old_due` BIGINT NOT NULL,
  `new_plate` VARCHAR(24) NOT NULL,
  `new_pickup` BIGINT NOT NULL,
  `new_due` BIGINT NOT NULL,
  `changed_by` VARCHAR(80) NOT NULL,
  `changed_at` BIGINT NOT NULL,
  PRIMARY KEY (`id`),
  FOREIGN KEY (`changed_by`) REFERENCES `operators` (`name`) ON UPDATE NO ACTION,
  FOREIGN KEY (`booking_id`) REFERENCES `bookings` (`id`) ON UPDATE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `alert_reads` (
  `pause_id` BIGINT NOT NULL,
  `device` VARCHAR(80) NOT NULL,
  `read_at` BIGINT NOT NULL,
  PRIMARY KEY (`pause_id`, `device`),
  FOREIGN KEY (`pause_id`) REFERENCES `pauses` (`id`) ON UPDATE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `vehicle_activity` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `plate` VARCHAR(24) NOT NULL,
  `action` VARCHAR(80) NOT NULL,
  `operator_name` VARCHAR(80),
  `happened_at` BIGINT NOT NULL,
  PRIMARY KEY (`id`),
  FOREIGN KEY (`operator_name`) REFERENCES `operators` (`name`) ON UPDATE NO ACTION,
  FOREIGN KEY (`plate`) REFERENCES `vehicles` (`plate`) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `sessions` (
  `token` VARCHAR(64) NOT NULL,
  `expires` BIGINT NOT NULL,
  PRIMARY KEY (`token`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE fleet_write_lock (id INT PRIMARY KEY) ENGINE=InnoDB;
INSERT INTO fleet_write_lock VALUES (1);

CREATE TABLE login_limits (address VARCHAR(64) PRIMARY KEY, window_start BIGINT NOT NULL, attempts INT NOT NULL) ENGINE=InnoDB;
