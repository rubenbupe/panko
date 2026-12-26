package com.panko.data.db

import android.content.Context
import androidx.room3.Database
import androidx.room3.Room
import androidx.room3.RoomDatabase
import androidx.room3.ColumnTypeConverters

@Database(
    entities = [
        RecipeEntity::class, CollectionEntity::class, MealPlanEntryEntity::class, ShoppingItemEntity::class,
        TagEntity::class, FeedEntity::class, SyncRecordEntity::class, SpaceEntity::class, ActiveSpaceEntity::class,
    ],
    version = 5,
    exportSchema = false,
)
@ColumnTypeConverters(Converters::class)
abstract class PankoDatabase : RoomDatabase() {
    abstract fun recipeDao(): RecipeDao
    abstract fun collectionDao(): CollectionDao
    abstract fun mealPlanDao(): MealPlanDao
    abstract fun shoppingDao(): ShoppingDao
    abstract fun tagDao(): TagDao
    abstract fun feedDao(): FeedDao
    abstract fun syncDao(): SyncDao

    companion object {
        fun build(context: Context): PankoDatabase = buildPankoDatabase(context)
    }
}

private fun buildPankoDatabase(context: Context): PankoDatabase =
    Room.databaseBuilder(context.applicationContext, PankoDatabase::class.java, "panko.db")
        .addMigrations(Migrations.MIGRATION_1_2, Migrations.MIGRATION_2_3, Migrations.MIGRATION_3_4, Migrations.MIGRATION_4_5)
        .build()
