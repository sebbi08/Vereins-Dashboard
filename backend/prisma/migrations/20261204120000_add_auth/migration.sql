-- CreateTable
CREATE TABLE "Session" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "tokenHash" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "groups" TEXT NOT NULL,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "groupsCheckedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "AuthGroup" (
    "name" TEXT NOT NULL PRIMARY KEY,
    "lastSeenAt" DATETIME
);

-- CreateTable
CREATE TABLE "AreaGrant" (
    "groupName" TEXT NOT NULL,
    "area" TEXT NOT NULL,

    PRIMARY KEY ("groupName", "area")
);

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");
