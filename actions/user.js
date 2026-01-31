"use server";

import { db } from "@/lib/prisma";
import { auth } from "@clerk/nextjs/server";
import { GoogleGenAI } from "@google/genai";
import { revalidatePath } from "next/cache";

// --------------------
// Gemini setup
// --------------------
if (!process.env.GEMINI_API_KEY) {
  throw new Error("GEMINI_API_KEY is not set");
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

// --------------------
// GENERATE AI INSIGHTS
// --------------------
export async function generateAIInsights(industry) {
  const prompt = `
Analyze the current state of the ${industry} industry and return insights
in ONLY the following valid JSON format.

Do NOT include markdown, backticks, or explanations.

{
  "salaryRanges": [
    { "role": "string", "min": number, "max": number, "median": number, "location": "string" }
  ],
  "growthRate": number,
  "demandLevel": "High" | "Medium" | "Low",
  "topSkills": ["skill1", "skill2"],
  "marketOutlook": "Positive" | "Neutral" | "Negative",
  "keyTrends": ["trend1", "trend2"],
  "recommendedSkills": ["skill1", "skill2"]
}

Rules:
- Include at least 5 common roles in salaryRanges
- Growth rate must be a percentage number (e.g., 12.5)
- Include at least 5 skills and trends
`;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: [
        {
          role: "user",
          parts: [{ text: prompt }],
        },
      ],
    });

    const rawText = response.text?.trim();
    if (!rawText) throw new Error("Empty Gemini response");

    const cleanedText = rawText.replace(/```json|```/g, "").trim();
    const insights = JSON.parse(cleanedText);

    if (
      !insights.salaryRanges ||
      !Array.isArray(insights.salaryRanges) ||
      typeof insights.growthRate !== "number"
    ) {
      throw new Error("Invalid insights format");
    }

    return insights;
  } catch (error) {
    console.error("Error generating AI insights:", error.message);
    throw new Error("Failed to generate industry insights");
  }
}

// --------------------
// UPDATE USER PROFILE
// --------------------
export async function updateUser(data) {
  const { userId } = await auth();
  if (!userId) throw new Error("Unauthorized");

  const user = await db.user.findUnique({ where: { clerkUserId: userId } });
  if (!user) throw new Error("User not found");

  let industryInsight = null;

  try {
    // Try to fetch existing industry insight
    const existingInsight = await db.industryInsight.findUnique({
      where: { industry: data.industry },
    });

    if (!existingInsight) {
      try {
        // Generate AI insights
        const insights = await generateAIInsights(data.industry);
        industryInsight = await db.industryInsight.create({
          data: {
            industry: data.industry,
            ...insights,
            nextUpdate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          },
        });
      } catch (aiError) {
        console.error("AI insight generation failed, continuing user update:", aiError.message);
      }
    } else {
      industryInsight = existingInsight;
    }

    // Update the user
    const updatedUser = await db.user.update({
      where: { id: user.id },
      data: {
        industry: data.industry,
        experience: data.experience,
        bio: data.bio,
        skills: data.skills,
      },
    });

    revalidatePath("/");

    return { updatedUser, industryInsight };
  } catch (error) {
    console.error("Error updating user:", error.message);
    throw new Error(error.message || "Failed to update profile");
  }
}

// --------------------
// CHECK ONBOARDING STATUS
// --------------------
export async function getUserOnboardingStatus() {
  const { userId } = await auth();
  if (!userId) throw new Error("Unauthorized");

  try {
    const user = await db.user.findUnique({
      where: { clerkUserId: userId },
      select: { industry: true },
    });

    return {
      isOnboarded: !!user?.industry,
    };
  } catch (error) {
    console.error("Error checking onboarding status:", error.message);
    throw new Error("Failed to check onboarding status");
  }
}
