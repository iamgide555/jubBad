-- CreateTable
CREATE TABLE "LineStarterList" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "groupId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "LineStarterList_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group" ("code") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Added by hand: SQLite adds these in place, so no table with data is rebuilt.
ALTER TABLE "Group" ADD COLUMN "defaultVenue" TEXT;
ALTER TABLE "Group" ADD COLUMN "playDays" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "Group" ADD COLUMN "listSlots" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "Group" ADD COLUMN "listSize" INTEGER NOT NULL DEFAULT 12;
ALTER TABLE "Player" ADD COLUMN "regular" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "LineStarterList_groupId_date_key" ON "LineStarterList"("groupId", "date");
