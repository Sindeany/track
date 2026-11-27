ALTER TABLE `visits` ADD `city` varchar(120);--> statement-breakpoint
ALTER TABLE `visits` ADD `district` varchar(120);--> statement-breakpoint
CREATE INDEX `visits_city_district_idx` ON `visits` (`city`,`district`);