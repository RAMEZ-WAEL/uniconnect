-- Runs once, when the Docker volume is first initialised.
-- Creates the dedicated database used by automated tests.
CREATE DATABASE uniconnect_test OWNER uniconnect;
CREATE DATABASE uniconnect_e2e OWNER uniconnect;
