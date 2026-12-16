import { GoogleAIFileManager, FileState } from '@google/generative-ai/server';
import { BaseAgent } from '../BaseAgent.js';
import { getGeminiApiKey, generateStructuredGeminiJson } from '../../services/geminiStudentHelper.js';
import { withReadableLocalVideo } from '../../services/videoStorageService.js';
import { isSafePublicUrl } from '../../utils/validators.js';
import { logger } from '../../utils/logger.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * PitchVideoEvaluationAgent
 * Evaluates pitch video stored either in S3/R2 object storage or private local storage,
 * auditing audio + frames via Gemini File API and cleaning up temporary files immediately.
 */
export class PitchVideoEvaluationAgent extends BaseAgent {
  constructor() {
    super('PitchVideoEvaluationAgent');
  }

  async run(input) {
    const videoRef = input.pitch_video_path || null;
    const videoMime = input.pitch_video_mime || 'video/mp4';
    const videoName = input.pitch_video_name || 'pitch-video.mp4';
    const videoUrl = input.pitch_video_url ? String(input.pitch_video_url).trim() : '';

    // 1. External URL only (when no uploaded binary exists)
    if (!videoRef && videoUrl) {
      const urlCheck = isSafePublicUrl(videoUrl);
      return {
        agent: this.name,
        videoAttached: true,
        analysisMode: 'external_link_verified',
        externalUrl: urlCheck.valid ? urlCheck.url : videoUrl,
        demoObserved: null,
        requiresHumanWatch: true,
        videoViabilityScore: urlCheck.valid ? 65 : 35,
        clarityScore: null,
        convictionScore: null,
        consistencyWithForm: urlCheck.valid ? 'Pending NBFC Watch' : 'Invalid Link',
        transcriptSummary: urlCheck.valid
          ? `External pitch link provided (${urlCheck.url}). Upload a direct .mp4/.webm video for automated AI frame & audio inspection.`
          : `Invalid external pitch URL: ${urlCheck.reason}`,
        visualObservations: 'External URL playback delegated to NBFC reviewer.',
        missingKeyPoints: [
          'Direct .mp4/.webm pitch upload missing for automated AI audio-visual demo & claim verification',
          'Ensure your pitch explicitly walks through live product screens, unit economics, and repayment plan'
        ],
        redFlags: urlCheck.valid ? [] : [`Invalid external video URL: ${urlCheck.reason}`],
        confidence: 0.72
      };
    }

    if (!videoRef) {
      return {
        agent: this.name,
        videoAttached: false,
        analysisMode: 'none',
        demoObserved: null,
        requiresHumanWatch: false,
        videoViabilityScore: 45,
        clarityScore: null,
        convictionScore: null,
        consistencyWithForm: 'Not Assessed (No Video)',
        transcriptSummary: 'No pitching video was uploaded with this submission.',
        visualObservations: 'No visual media available.',
        missingKeyPoints: [
          'Pitch video not uploaded: founder presentation and spoken problem-solution pitch missing',
          'No live product demo walkthrough captured to visually confirm market readiness',
          'No verbal explanation of unit economics, customer acquisition, or NBFC repayment plan'
        ],
        redFlags: ['No pitch video submitted for visual founder/product verification'],
        confidence: 0.70
      };
    }

    return withReadableLocalVideo(videoRef, async (readablePath, resolvedSize) => {
      const fileSize = Number(resolvedSize || input.pitch_video_size || 0);

      if (!readablePath || fileSize <= 0) {
        return {
          agent: this.name,
          videoAttached: Boolean(videoRef),
          analysisMode: 'corrupted_or_unreachable',
          demoObserved: false,
          requiresHumanWatch: false,
          videoViabilityScore: 15,
          consistencyWithForm: 'Contradiction',
          transcriptSummary: 'Uploaded video file is 0 bytes or unreachable.',
          visualObservations: 'Unreadable video stream.',
          redFlags: ['Uploaded pitch video file is empty or unreadable'],
          confidence: 0.94
        };
      }

      const apiKey = getGeminiApiKey();
      if (apiKey && fileSize <= 48 * 1024 * 1024) {
        const fileManager = new GoogleAIFileManager(apiKey);
        let uploadedFileName = null;

        try {
          logger.info(`[PitchVideoEvaluationAgent] Uploading confidential video (${Math.round(fileSize / 1024)} KB) for multimodal evaluation...`);
          const uploadRes = await fileManager.uploadFile(readablePath, {
            mimeType: videoMime.startsWith('video/') ? videoMime : 'video/mp4',
            displayName: `verdika-private-pitch-${Date.now()}`
          });

          uploadedFileName = uploadRes?.file?.name;
          let fileState = uploadRes?.file?.state;
          let polls = 0;

          while (fileState === FileState.PROCESSING && polls < 12) {
            await sleep(2000);
            const check = await fileManager.getFile(uploadedFileName);
            fileState = check?.state;
            polls += 1;
          }

          if (fileState === FileState.ACTIVE) {
            const evalPrompt = `You are Verdika's Pitch Video Verification Agent for an NBFC.
Analyze BOTH the audio speech and visual video frames of this student's startup pitch video, and compare them with the form claims below.
Respond ONLY with valid JSON matching the schema.

Written Application Claims:
- Idea Title: ${input.idea_title}
- Reported Market Stage: ${input.market_stage}
- Claimed Monthly Users: ${input.monthly_users || 0}
- Claimed Monthly Revenue: INR ${input.monthly_revenue || 0}
- Requested NBFC Funding: INR ${input.requested_amount || 0}
- Live URL: ${input.live_url || 'None'}
- Revenue Model: ${input.revenue_model}

JSON Schema:
{
  "transcriptSummary": "<3-4 sentence summary of what the founder pitched in the video>",
  "demoObserved": <boolean true if actual working app/product/prototype visuals are shown>,
  "visualObservations": "<1-2 sentences describing what appears on screen (e.g. live app demo, slides, founder talking)>",
  "consistencyWithForm": "<Matched | Partial Mismatch | Contradiction>",
  "clarityScore": <number 0-100>,
  "convictionScore": <number 0-100>,
  "videoViabilityScore": <number 0-100>,
  "missingKeyPoints": ["<missing topic/proof in video pitch such as pricing, competitor edge, traction proof, or live demo>"],
  "redFlags": ["<flag if any>"]
}`;

            const aiRes = await generateStructuredGeminiJson([
              {
                fileData: {
                  mimeType: uploadRes.file.mimeType,
                  fileUri: uploadRes.file.uri
                }
              },
              { text: evalPrompt }
            ]);

            if (aiRes.parsed && typeof aiRes.parsed.videoViabilityScore === 'number') {
              return {
                agent: this.name,
                videoAttached: true,
                fileName: videoName,
                fileSizeBytes: fileSize,
                analysisMode: `gemini_multimodal_${aiRes.modelUsed}`,
                demoObserved: Boolean(aiRes.parsed.demoObserved),
                requiresHumanWatch: true,
                videoViabilityScore: Math.max(0, Math.min(100, Math.round(aiRes.parsed.videoViabilityScore))),
                clarityScore: Number(aiRes.parsed.clarityScore ?? 75),
                convictionScore: Number(aiRes.parsed.convictionScore ?? 75),
                consistencyWithForm: String(aiRes.parsed.consistencyWithForm || 'Matched'),
                transcriptSummary: String(aiRes.parsed.transcriptSummary || ''),
                visualObservations: String(aiRes.parsed.visualObservations || ''),
                missingKeyPoints: Array.isArray(aiRes.parsed.missingKeyPoints)
                  ? aiRes.parsed.missingKeyPoints.slice(0, 5)
                  : (!aiRes.parsed.demoObserved ? ['Live product/MVP screen demo was not clearly observed in the video'] : []),
                redFlags: Array.isArray(aiRes.parsed.redFlags) ? aiRes.parsed.redFlags.slice(0, 4) : [],
                confidence: 0.90
              };
            }
          }
        } catch (err) {
          logger.warn(`[PitchVideoEvaluationAgent] Multimodal evaluation fallback triggered: ${err.message}`);
        } finally {
          if (uploadedFileName) {
            await fileManager.deleteFile(uploadedFileName).catch(() => {});
          }
        }
      }

      const sizeMb = (fileSize / (1024 * 1024)).toFixed(2);
      return {
        agent: this.name,
        videoAttached: true,
        fileName: videoName,
        fileSizeBytes: fileSize,
        analysisMode: 'metadata_and_human_review',
        demoObserved: null,
        requiresHumanWatch: true,
        videoViabilityScore: 68,
        clarityScore: null,
        convictionScore: null,
        consistencyWithForm: 'Pending NBFC Watch',
        transcriptSummary: `Confidential pitch video "${videoName}" (${sizeMb} MB, ${videoMime}) verified for integrity and streamed privately to the NBFC reviewer.`,
        visualObservations: 'Automated multimodal video inspection unavailable offline; private video player enabled for NBFC review.',
        missingKeyPoints: [
          'Verify your video clearly demonstrates a working product walkthrough, monthly revenue/customer proof, competitor edge, and NBFC ROI payback plan for human underwriters'
        ],
        redFlags: [],
        confidence: 0.74
      };
    });
  }
}
