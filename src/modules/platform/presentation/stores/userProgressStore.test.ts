import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import type { UserProfile } from "@/modules/profile/presentation";

const mockUserProfile = ref<UserProfile>({});

vi.mock("@/modules/profile/presentation", () => ({
  useUserProfileStore: () => ({
    get userProfile() {
      return mockUserProfile.value;
    },
  }),
}));

vi.mock("@/modules/trainingLogs/presentation", () => ({
  useExerciseLogsStore: () => ({
    exerciseLogs: [],
  }),
}));

vi.mock("@/modules/trainingSummary/presentation", () => ({
  useTrainingSummaryStore: () => ({
    historicalLogs: [],
  }),
}));

import { useUserProgressStore } from "./userProgressStore";

describe("userProgressStore", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockUserProfile.value = {};
  });

  it("reactively updates userProgress.avatar when profile avatar preference changes", () => {
    const store = useUserProgressStore();

    expect(store.userProgress.avatar).toBe("/assets/ranks/male/rank-1-standard.webp");

    mockUserProfile.value = { avatarGender: "female", avatarStartBuild: "full" };
    expect(store.userProgress.avatar).toBe("/assets/ranks/female/rank-1-full.webp");

    mockUserProfile.value = { avatarGender: "male", avatarStartBuild: "lean" };
    expect(store.userProgress.avatar).toBe("/assets/ranks/male/rank-1-lean.webp");
  });
});
