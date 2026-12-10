# Deploy CJM on Hostinger Web Hosting

Use PHP 8.2 or newer with PDO MySQL and mbstring. The same frontend uses the PHP JSON API on the hosted site and the Python JSON API on your Mac.

1. Add `cjm.cbdigitals.com` to the Hostinger web hosting plan as a PHP website with its own document root and enable HTTPS.
2. Create a dedicated MySQL or MariaDB database and user in hPanel. In phpMyAdmin, import `schema.mysql.sql` into that empty database. A separate schema can be used for a staging import.
3. Run the exporter from the repository directory. Save the output outside the repository and outside the website document root.

   ```sh
   python3 hosting/export-data.py .data/fleet.sqlite3 /path/outside/repo/cjm-import.sql
   ```

   Import the data file into the initialized database. Check the imported counts against the export summary. The export carries the saved fleet and booking records, including activity and alerts. Operators sign in again on the hosted app. At cutover, stop edits on the old system and export again if local records changed after the first export.
4. Copy the contents of `web/`, including `.htaccess`, into the new site's document root. Copy `cjm-config.example.php` as `cjm-config.php` in the site's parent directory, outside every public website directory. Alternatively, set `CJM_CONFIG` to a private absolute path on the server. Use the database server name shown in hPanel if it differs from the example. Fill all configuration values before making the URL available.
5. Set a new team password and generate its PHP `password_hash` locally. The snippet below reads the password with terminal echo disabled and keeps it out of the command arguments.

   ```sh
   (
     trap 'stty echo' EXIT
     printf 'Team password: ' >&2
     stty -echo
     php -r '$p = rtrim(fgets(STDIN), "\r\n"); echo PHP_EOL, password_hash($p, PASSWORD_DEFAULT), PHP_EOL;'
   )
   ```

   Store the hash as `password_hash` and the database password as `db_password` in the private config. Keep the config, import SQL, and database backups out of Git.
6. Verify HTTPS and sign in. Compare fleet and booking totals with the local app. Test two attempts to reserve the same car and time, release and return, pause and resume, and Sales Performance against a test database before inviting the team.

For a future VPS, you can deploy this same PHP/MySQL version and migrate it with a MySQL backup. The original Python version and its pre-migration SQLite database are available in the separate local backup.
