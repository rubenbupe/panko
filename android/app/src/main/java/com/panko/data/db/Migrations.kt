package com.panko.data.db

import androidx.room3.migration.Migration
import androidx.sqlite.execSQL

/**
 * Real migrations (no destructive wipes: there may be unsynced data).
 * The CREATE statements reproduce exactly the ones Room generates for the current schema.
 */
object Migrations {
    /**
     * DB version 1 → 2: recipes with nutrition, tags, additional photos and lastViewedAt (local);
     * plan with kind/sortIndex and optional `meal`; tags and feeds tables.
     */
    val MIGRATION_1_2 = Migration(1, 2) { db ->
        db.execSQL("ALTER TABLE `recipes` ADD COLUMN `nutrition` TEXT NOT NULL DEFAULT ''")
        db.execSQL("ALTER TABLE `recipes` ADD COLUMN `tagIds` TEXT NOT NULL DEFAULT '[]'")
        db.execSQL("ALTER TABLE `recipes` ADD COLUMN `extraImageHashes` TEXT NOT NULL DEFAULT '[]'")
        db.execSQL("ALTER TABLE `recipes` ADD COLUMN `lastViewedAt` INTEGER")

        // `meal` becomes nullable: SQLite can't change nullability → the table is recreated.
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS `meal_plan_new` (`id` TEXT NOT NULL, `day` TEXT NOT NULL, `meal` TEXT, " +
                "`recipeId` TEXT, `title` TEXT NOT NULL, `servings` INTEGER NOT NULL, `createdAt` INTEGER NOT NULL, " +
                "`updatedAt` INTEGER NOT NULL, `deleted` INTEGER NOT NULL, `dirty` INTEGER NOT NULL, " +
                "`kind` TEXT NOT NULL DEFAULT 'recipe', `sortIndex` INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(`id`))",
        )
        // Entries without a recipe were free text → notes.
        db.execSQL(
            "INSERT INTO `meal_plan_new` (`id`, `day`, `meal`, `recipeId`, `title`, `servings`, `createdAt`, `updatedAt`, " +
                "`deleted`, `dirty`, `kind`, `sortIndex`) " +
                "SELECT `id`, `day`, `meal`, `recipeId`, `title`, `servings`, `createdAt`, `updatedAt`, `deleted`, `dirty`, " +
                "CASE WHEN `recipeId` IS NULL THEN 'note' ELSE 'recipe' END, 0 FROM `meal_plan`",
        )
        db.execSQL("DROP TABLE `meal_plan`")
        db.execSQL("ALTER TABLE `meal_plan_new` RENAME TO `meal_plan`")
        db.execSQL("CREATE INDEX IF NOT EXISTS `index_meal_plan_day` ON `meal_plan` (`day`)")
        db.execSQL("CREATE INDEX IF NOT EXISTS `index_meal_plan_dirty` ON `meal_plan` (`dirty`)")

        db.execSQL(
            "CREATE TABLE IF NOT EXISTS `tags` (`id` TEXT NOT NULL, `name` TEXT NOT NULL, `color` TEXT NOT NULL, " +
                "`createdAt` INTEGER NOT NULL, `updatedAt` INTEGER NOT NULL, `deleted` INTEGER NOT NULL, " +
                "`dirty` INTEGER NOT NULL, PRIMARY KEY(`id`))",
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS `index_tags_dirty` ON `tags` (`dirty`)")
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS `feeds` (`id` TEXT NOT NULL, `url` TEXT NOT NULL, `title` TEXT NOT NULL, " +
                "`createdAt` INTEGER NOT NULL, `updatedAt` INTEGER NOT NULL, `deleted` INTEGER NOT NULL, " +
                "`dirty` INTEGER NOT NULL, PRIMARY KEY(`id`))",
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS `index_feeds_dirty` ON `feeds` (`dirty`)")
    }

    /**
     * DB version 2 → 3 (sync server, docs/ARCHITECTURE.md §4.4 and §15.1): `spaceId` column on the UI tables and sync state
     * tables. The record values of each record are computed by SyncEngine.reconcile, in code; only the schema changes here.
     */
    val MIGRATION_2_3 = Migration(2, 3) { db ->
        for (table in listOf("recipes", "collections", "meal_plan", "tags", "feeds", "shopping_items")) {
            db.execSQL("ALTER TABLE `$table` ADD COLUMN `spaceId` TEXT")
            db.execSQL("CREATE INDEX IF NOT EXISTS `index_${table}_spaceId` ON `$table` (`spaceId`)")
        }
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS `sync_records` (`type` TEXT NOT NULL, `id` TEXT NOT NULL, `spaceId` TEXT, " +
                "`fields` TEXT NOT NULL, `dirtyFields` TEXT NOT NULL, `dirty` INTEGER NOT NULL, `syncIssue` TEXT, `meta` TEXT, " +
                "`localUpdatedAt` INTEGER NOT NULL, PRIMARY KEY(`type`, `id`))",
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS `index_sync_records_spaceId` ON `sync_records` (`spaceId`)")
        db.execSQL("CREATE INDEX IF NOT EXISTS `index_sync_records_dirty` ON `sync_records` (`dirty`)")
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS `sync_spaces` (`spaceId` TEXT NOT NULL, `name` TEXT NOT NULL, `kind` TEXT NOT NULL, " +
                "`role` TEXT NOT NULL, `memberCount` INTEGER NOT NULL, `cursor` INTEGER NOT NULL, `epoch` TEXT, " +
                "`lastSyncAt` INTEGER NOT NULL, `seq` INTEGER NOT NULL, PRIMARY KEY(`spaceId`))",
        )
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS `active_space` (`slot` INTEGER NOT NULL, `spaceId` TEXT NOT NULL, PRIMARY KEY(`slot`))",
        )
    }

    /** DB version 3 → 4: the recipes a shopping item is for (docs/ARCHITECTURE.md §4.2); null until sync or an edit sets it. */
    val MIGRATION_3_4 = Migration(3, 4) { db ->
        db.execSQL("ALTER TABLE `shopping_items` ADD COLUMN `recipes` TEXT")
    }

    /** DB version 4 → 5: the recipe's `cutouts` (cutout cards, docs/ARCHITECTURE.md §4.6) as JSON; "" = none. */
    val MIGRATION_4_5 = Migration(4, 5) { db ->
        db.execSQL("ALTER TABLE `recipes` ADD COLUMN `cutouts` TEXT NOT NULL DEFAULT ''")
    }
}
