"use server";

import { db } from "@/lib/prisma";
import { auth } from "@clerk/nextjs/server";
import { GoogleGenAI } from "@google/genai";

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

    // Defensive cleanup (handles accidental formatting)
    const cleanedText = rawText.replace(/```json|```/g, "").trim();

    const insights = JSON.parse(cleanedText);

    // Minimal validation
    if (
      !insights.salaryRanges ||
      !Array.isArray(insights.salaryRanges) ||
      typeof insights.growthRate !== "number"
    ) {
      throw new Error("Invalid insights format");
    }

    return insights;
  } catch (error) {
    console.error("Error generating AI insights:", error);
    throw new Error("Failed to generate industry insights");
  }
}

// --------------------
// GET / CREATE INSIGHTS
// --------------------
export async function getIndustryInsights() {
  const { userId } = await auth();
  if (!userId) throw new Error("Unauthorized");

  const user = await db.user.findUnique({
    where: { clerkUserId: userId },
    include: {
      industryInsight: true,
    },
  });

  if (!user) throw new Error("User not found");

  // Generate insights if missing
  if (!user.industryInsight) {
    const insights = await generateAIInsights(user.industry);

    return await db.industryInsight.create({
      data: {
        industry: user.industry,
        salaryRanges: insights.salaryRanges,
        growthRate: insights.growthRate,
        demandLevel: insights.demandLevel,
        topSkills: insights.topSkills,
        marketOutlook: insights.marketOutlook,
        keyTrends: insights.keyTrends,
        recommendedSkills: insights.recommendedSkills,
        nextUpdate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
  }

  return user.industryInsight;
}
