import PDFDocument from 'pdfkit';
import { sendEmail } from './notificationService.js';
import { Notification } from '../models/Notification.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

/**
 * Compiles structured feedback highlights & recommendations from all 5 AI agents
 * covering missing video key points, uniqueness gaps, market capture, and ROI/repayment.
 */
export function buildStudentDiagnosticSummary(idea) {
  const live = idea.live_market_result || {};
  const uniq = idea.uniqueness_result || {};
  const rev = idea.revenue_result || {};
  const vid = idea.video_eval_result || {};
  const adv = idea.adversarial_result || {};

  const videoMissing = Array.isArray(vid.missingKeyPoints) && vid.missingKeyPoints.length > 0
    ? vid.missingKeyPoints
    : [
        ...(vid.videoAttached ? [] : ['No pitch video was uploaded to verify founder clarity & live demo']),
        ...(vid.demoObserved === false ? ['Live product/MVP screen demonstration was missing in the video'] : []),
        ...(vid.redFlags || [])
      ];

  const uniquenessGaps = Array.isArray(uniq.weaknesses) && uniq.weaknesses.length > 0
    ? uniq.weaknesses
    : (!uniq.isUnique ? ['Limited differentiation relative to existing solutions'] : []);

  const marketCaptureGaps = Array.isArray(live.flags) ? [...live.flags] : [];
  if ((idea.monthly_users || 0) < 50 && live.isWorkingInMarket) {
    marketCaptureGaps.push('Early user base is still small; highlight repeatable campus/customer acquisition channels');
  }

  const roiConcerns = Array.isArray(rev.concerns) ? [...rev.concerns] : [];
  if (rev.revenueCoverageRatio < 1 && idea.requested_amount > 0) {
    roiConcerns.push(`Current revenue coverage (${rev.revenueCoverageRatio || 0}x EMI) indicates funding depends on projected growth`);
  }

  const recommendations = [
    ...(videoMissing.length ? [`Strengthen pitch video: ${videoMissing[0]}`] : []),
    ...(uniquenessGaps.length ? [`Sharpen competitive moat: ${uniquenessGaps[0]}`] : []),
    ...(marketCaptureGaps.length ? [`Expand market capture proof: ${marketCaptureGaps[0]}`] : []),
    ...(roiConcerns.length ? [`Clarify ROI & repayment plan: ${roiConcerns[0]}`] : []),
    ...(Array.isArray(adv.vulnerabilitiesDetected) && adv.vulnerabilitiesDetected.length > 0
      ? [`Resolve consistency flag: ${adv.vulnerabilitiesDetected[0]}`]
      : [])
  ];

  if (recommendations.length === 0) {
    recommendations.push('Strong across market traction, uniqueness, ROI, and pitch verification — ready for NBFC underwriting review.');
  }

  return {
    videoMissing: videoMissing.length ? videoMissing : ['No major gaps detected in submitted pitch media.'],
    uniquenessGaps: uniquenessGaps.length ? uniquenessGaps : ['Strong differentiation articulated; attach any IP/patent filings if applicable.'],
    marketCaptureGaps: marketCaptureGaps.length ? marketCaptureGaps : ['Active market capture signals verified cleanly.'],
    roiConcerns: roiConcerns.length ? roiConcerns : ['Projected ROI & EMI coverage ratios look healthy.'],
    recommendations
  };
}

/**
 * Generates a detailed PDF Diagnostic Report for the student covering:
 * - Pitch Video evaluation & missing key points
 * - Uniqueness & competitor moat gaps
 * - Market capture & live verification findings
 * - Return on Investment (ROI) & repayment metrics
 * - Adversarial consistency audit & action plan
 */
export function generateStudentIdeaFeedbackPdfBuffer(idea, companyName = 'Target NBFC', { audience = 'student' } = {}) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 48, size: 'A4' });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const live = idea.live_market_result || {};
      const uniq = idea.uniqueness_result || {};
      const rev = idea.revenue_result || {};
      const vid = idea.video_eval_result || {};
      const adv = idea.adversarial_result || {};
      const diag = buildStudentDiagnosticSummary(idea);
      const isNbfcView = audience === 'nbfc';

      const detectedLang = vid.detectedLanguage || 'English';
      const translationLabel = vid.translatedToEnglish
        ? `${detectedLang} (Auto-Detected -> Translated to English for NBFC)`
        : `${detectedLang} (Report Language: English)`;

      const addSectionHeader = (title) => {
        doc.moveDown(0.8);
        doc.fontSize(12.5).fillColor('#4338ca').text(title);
        doc.moveDown(0.25);
        doc.fontSize(10).fillColor('#1e293b');
      };

      const addBulletList = (items) => {
        for (const item of items) {
          doc.fontSize(9.5).fillColor('#334155').text(`• ${String(item)}`, { indent: 10, lineGap: 2 });
        }
      };

      // Title & Metadata
      doc.fontSize(18).fillColor('#0f172a').text(
        isNbfcView
          ? 'Verdika NBFC Confidential Venture & Translated Pitch Report (English)'
          : 'Verdika Student Venture AI Diagnostic Report'
      );
      doc.fontSize(9.5).fillColor('#64748b').text(`Confidential Report for ${idea.student_name || 'Student Founder'} & ${companyName} | Report Language: English | Generated ${new Date().toUTCString()}`);
      doc.moveDown(0.8);

      doc.fontSize(10.5).fillColor('#0f172a')
        .text(`Idea ID: ${idea.id}    |    Startup Title: ${idea.idea_title}`)
        .text(`Target NBFC: ${companyName}    |    Funding Ask: INR ${Number(idea.requested_amount || 0).toLocaleString('en-IN')} (${idea.tenure_months || 24} mo)`)
        .text(`Overall AI Score: ${idea.overall_ai_score}/100    |    Routing Status: ${idea.status === 'sent_to_nbfc' ? 'VERIFIED & SENT TO NBFC' : 'AI FEEDBACK: NEEDS STRENGTHENING'}`);

      if (idea.ai_summary) {
        doc.moveDown(0.4);
        doc.fontSize(9.5).fillColor('#334155').text(`Summary: ${idea.ai_summary}`, { lineGap: 2 });
      }

      // 1. Pitch Video, Multilingual Auto-Detection & Missing Key Points
      addSectionHeader(`1. Multilingual Pitch Video Evaluation & Missing Key Points (${vid.videoViabilityScore ?? 0}/100)`);
      doc.fontSize(9.5).fillColor('#1e293b')
        .text(`Detected Video Language: ${translationLabel}`)
        .text(`Demo Observed: ${vid.demoObserved === true ? 'Yes' : vid.demoObserved === false ? 'No' : 'Pending NBFC Watch'}   |   Claim Consistency: ${vid.consistencyWithForm || 'Assessed'}`);
      if (vid.englishTranslatedTranscript || vid.transcriptSummary) {
        doc.moveDown(0.2);
        doc.fontSize(9.5).fillColor('#334155').text(
          `English Pitch Translation / Summary: ${vid.englishTranslatedTranscript || vid.transcriptSummary}`,
          { lineGap: 2 }
        );
      }
      if (vid.originalTranscriptExcerpt) {
        doc.moveDown(0.15);
        doc.fontSize(9).fillColor('#64748b').text(`Original Language Excerpt (${detectedLang}): ${vid.originalTranscriptExcerpt}`, { lineGap: 2 });
      }
      doc.moveDown(0.25);
      doc.fontSize(9.5).fillColor('#991b1b').text('Missing Key Points / Pitch Gaps:');
      addBulletList(diag.videoMissing);

      // 2. Uniqueness & Competitive Edge
      addSectionHeader(`2. Lack of Uniqueness & Competitive Analysis (${uniq.uniquenessScore ?? 0}/100)`);
      doc.fontSize(9.5).fillColor('#1e293b').text(`Differentiated: ${uniq.isUnique ? 'Yes' : 'Needs Stronger Moat'}`);
      if (uniq.marketComparison) {
        doc.fontSize(9.5).fillColor('#475569').text(`Market Positioning: ${uniq.marketComparison}`, { lineGap: 2 });
      }
      doc.moveDown(0.25);
      doc.fontSize(9.5).fillColor('#991b1b').text('Uniqueness Gaps / Risks:');
      addBulletList(diag.uniquenessGaps);

      // 3. Market Capture & Working Proof
      addSectionHeader(`3. Market Capture & Working Presence (${live.liveScore ?? 0}/100)`);
      doc.fontSize(9.5).fillColor('#1e293b')
        .text(`Stage: ${idea.market_stage}   |   Monthly Users: ${Number(idea.monthly_users || 0).toLocaleString()}   |   Live URL: ${idea.live_url || 'None provided'}`);
      if (live.evidenceSummary) {
        doc.fontSize(9.5).fillColor('#475569').text(`Evidence: ${live.evidenceSummary}`, { lineGap: 2 });
      }
      doc.moveDown(0.25);
      doc.fontSize(9.5).fillColor('#991b1b').text('Market Capture Gaps:');
      addBulletList(diag.marketCaptureGaps);

      // 4. Return on Investment (ROI) & Repayment Viability
      addSectionHeader(`4. Return on Investment (ROI) & NBFC Repayment Viability (${rev.revenueViabilityScore ?? 0}/100)`);
      doc.fontSize(9.5).fillColor('#1e293b')
        .text(`Monthly Revenue: INR ${Number(idea.monthly_revenue || 0).toLocaleString('en-IN')}   |   Annual Run-Rate: INR ${Number(rev.estimatedAnnualRunRate || 0).toLocaleString('en-IN')}`)
        .text(`Est. Monthly NBFC EMI: INR ${Number(rev.estimatedMonthlyEmi || 0).toLocaleString('en-IN')}   |   EMI Coverage: ${rev.revenueCoverageRatio ?? 0}x   |   Est. Annual ROI: ${rev.annualRoiPct ?? 0}%`);
      if (rev.roiSummary || rev.rationale) {
        doc.fontSize(9.5).fillColor('#475569').text(`${rev.roiSummary || ''} ${rev.rationale || ''}`.trim(), { lineGap: 2 });
      }
      doc.moveDown(0.25);
      doc.fontSize(9.5).fillColor('#991b1b').text('ROI & Cashflow Risks:');
      addBulletList(diag.roiConcerns);

      // 5. Action Plan & Adversarial Flags
      addSectionHeader(`5. Action Plan to Strengthen Funding Approval (Integrity Score: ${adv.robustnessScore ?? 100}/100)`);
      addBulletList(diag.recommendations);

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Dispatches the AI Diagnostic Feedback PDF to the student's registered email right after submission.
 */
export async function sendStudentIdeaDiagnosticEmail({ idea, companyName = 'Target NBFC' }) {
  const recipientEmail = String(idea?.student_email || '').trim();
  if (!recipientEmail) {
    return { success: false, error: 'Student email address is missing.' };
  }

  const diag = buildStudentDiagnosticSummary(idea);
  const live = idea.live_market_result || {};
  const uniq = idea.uniqueness_result || {};
  const rev = idea.revenue_result || {};
  const vid = idea.video_eval_result || {};

  const sentToNbfc = idea.status === 'sent_to_nbfc';
  const baseClientUrl = (config.clientOrigin || 'https://verdika.vercel.app').replace(/\/$/, '');
  const portalUrl = `${baseClientUrl}/student-ideas/${idea.id}`;

  const subject = `AI Pitch & Idea Diagnostic Report (${idea.overall_ai_score}/100) — ${idea.idea_title}`;

  const renderList = (arr) =>
    arr.map((x) => `<li style="margin: 4px 0; color: #334155;">${String(x)}</li>`).join('');

  const html = `
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8" /></head>
    <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; margin: 0; padding: 24px; color: #1e293b;">
      <div style="max-width: 640px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden;">
        <div style="background: #0f172a; padding: 24px; border-bottom: 3px solid ${sentToNbfc ? '#10b981' : '#f59e0b'};">
          <h1 style="color: #ffffff; margin: 0; font-size: 19px;">VERDIKA AI VENTURE DIAGNOSTIC REPORT</h1>
          <p style="color: #94a3b8; margin: 4px 0 0 0; font-size: 13px;">Confidential Evaluation • Only visible to you & ${companyName}</p>
        </div>

        <div style="padding: 28px 24px;">
          <p style="margin-top: 0; font-size: 15px;">Hi <strong>${idea.student_name || 'Founder'}</strong>,</p>
          <p style="font-size: 14px; line-height: 1.55; color: #475569;">
            Our 5 specialized AI agents have finished evaluating <strong>${idea.idea_title}</strong> (<code>${idea.id}</code>) for <strong>${companyName}</strong>. Your detailed Diagnostic PDF is attached below.
          </p>

          <div style="background: ${sentToNbfc ? '#ecfdf5' : '#fffbeb'}; border: 1px solid ${sentToNbfc ? '#a7f3d0' : '#fde68a'}; border-radius: 8px; padding: 14px; margin: 18px 0; text-align: center;">
            <div style="font-size: 12px; font-weight: 700; color: #64748b; text-transform: uppercase;">Overall AI Readiness Score</div>
            <div style="font-size: 26px; font-weight: 800; color: ${sentToNbfc ? '#059669' : '#d97706'};">${idea.overall_ai_score}/100</div>
            <div style="font-size: 13px; color: #334155; margin-top: 4px;">${sentToNbfc ? 'Verified & Privately Forwarded to NBFC' : 'Strengthen Key Gaps & Reapply'}</div>
          </div>

          <h3 style="color: #4338ca; font-size: 14px; margin: 18px 0 6px;">🎥 Pitch Video Gaps & Missing Key Points (${vid.videoViabilityScore ?? 0}/100)</h3>
          <ul style="margin: 0; padding-left: 18px; font-size: 13.5px;">${renderList(diag.videoMissing)}</ul>

          <h3 style="color: #4338ca; font-size: 14px; margin: 16px 0 6px;">💡 Lack of Uniqueness / Differentiation (${uniq.uniquenessScore ?? 0}/100)</h3>
          <ul style="margin: 0; padding-left: 18px; font-size: 13.5px;">${renderList(diag.uniquenessGaps)}</ul>

          <h3 style="color: #4338ca; font-size: 14px; margin: 16px 0 6px;">📈 Market Capture & Traction Analysis (${live.liveScore ?? 0}/100)</h3>
          <ul style="margin: 0; padding-left: 18px; font-size: 13.5px;">${renderList(diag.marketCaptureGaps)}</ul>

          <h3 style="color: #4338ca; font-size: 14px; margin: 16px 0 6px;">💰 Return on Investment (ROI) & Repayment (${rev.revenueViabilityScore ?? 0}/100)</h3>
          <p style="font-size: 13px; color: #475569; margin: 0 0 6px;">Est. EMI: ₹${Number(rev.estimatedMonthlyEmi || 0).toLocaleString('en-IN')}/mo • Annual Run-Rate: ₹${Number(rev.estimatedAnnualRunRate || 0).toLocaleString('en-IN')} • Est. ROI: ${rev.annualRoiPct ?? 0}%</p>
          <ul style="margin: 0; padding-left: 18px; font-size: 13.5px;">${renderList(diag.roiConcerns)}</ul>

          <div style="text-align: center; margin: 26px 0 10px;">
            <a href="${portalUrl}" style="background: #4f46e5; color: #ffffff; text-decoration: none; padding: 11px 24px; border-radius: 6px; font-weight: 600; font-size: 14px; display: inline-block;">
              Open Full Private Diagnostic Report →
            </a>
          </div>
        </div>
      </div>
    </body>
    </html>
  `;

  const text = [
    `VERDIKA AI VENTURE DIAGNOSTIC REPORT — ${idea.idea_title} (${idea.id})`,
    `Score: ${idea.overall_ai_score}/100 | Status: ${idea.status}`,
    `Target NBFC: ${companyName}`,
    '',
    `Pitch Video Missing Key Points: ${diag.videoMissing.join('; ')}`,
    `Uniqueness Gaps: ${diag.uniquenessGaps.join('; ')}`,
    `Market Capture Gaps: ${diag.marketCaptureGaps.join('; ')}`,
    `ROI & Repayment Notes: ${diag.roiConcerns.join('; ')}`,
    '',
    `View full private report: ${portalUrl}`
  ].join('\n');

  let attachments = [];
  try {
    const pdfBuffer = await generateStudentIdeaFeedbackPdfBuffer(idea, companyName);
    if (pdfBuffer && pdfBuffer.length > 0) {
      attachments.push({
        filename: `Verdika-Idea-Feedback-${idea.id}.pdf`,
        content: pdfBuffer
      });
    }
  } catch (pdfErr) {
    logger.warn(`[StudentFeedbackReport] PDF generation error for ${idea.id}:`, pdfErr.message);
  }

  try {
    const emailResult = await sendEmail({
      to: recipientEmail,
      subject,
      html,
      text,
      fromName: 'Verdika AI Venture Evaluator',
      attachments
    });

    await Notification.create({
      application_id: idea.id,
      recipient_email: recipientEmail,
      recipient_name: idea.student_name || null,
      subject,
      decision: idea.ai_decision || 'evaluated',
      content_html: html,
      status: 'sent'
    });

    logger.info(`[StudentFeedbackReport] Dispatched diagnostic PDF email to ${recipientEmail} for ${idea.id} [Provider: ${emailResult.provider}]`);
    return {
      success: true,
      sentVia: emailResult.provider,
      recipientEmail,
      pdfAttached: attachments.length > 0
    };
  } catch (err) {
    logger.error(`[StudentFeedbackReport Error] ${idea.id}:`, err.message);
    return { success: false, error: err.message, recipientEmail };
  }
}

/**
 * Automatically emails the target NBFC the confidential English-translated AI Evaluation + Pitch Report PDF
 * when a student idea passes AI verification and is routed into the NBFC queue.
 */
export async function sendNbfcTranslatedIdeaEmail({ idea, company }) {
  const nbfcEmail = String(company?.email || '').trim();
  const companyName = company?.name || 'NBFC Partner';
  if (!nbfcEmail) {
    return { success: false, error: 'Target NBFC contact email is not configured.' };
  }

  const live = idea.live_market_result || {};
  const uniq = idea.uniqueness_result || {};
  const rev = idea.revenue_result || {};
  const vid = idea.video_eval_result || {};
  const detectedLang = vid.detectedLanguage || 'English';

  const baseClientUrl = (config.clientOrigin || 'https://verdika.vercel.app').replace(/\/$/, '');
  const reviewUrl = `${baseClientUrl}/student-ideas/${idea.id}`;
  const subject = `New Verified Student Idea (${idea.overall_ai_score}/100, ${detectedLang} -> English) — ${idea.idea_title}`;

  const html = `
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8" /></head>
    <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; margin: 0; padding: 24px; color: #1e293b;">
      <div style="max-width: 640px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden;">
        <div style="background: #0f172a; padding: 24px; border-bottom: 3px solid #6366f1;">
          <h1 style="color: #ffffff; margin: 0; font-size: 19px;">VERDIKA CONFIDENTIAL NBFC DEAL MEMO (ENGLISH)</h1>
          <p style="color: #94a3b8; margin: 4px 0 0 0; font-size: 13px;">Zero-Leak Isolation • Visible only to ${companyName} & ${idea.student_name}</p>
        </div>

        <div style="padding: 28px 24px;">
          <p style="margin-top: 0; font-size: 15px;">Hello <strong>${companyName} Underwriting Desk</strong>,</p>
          <p style="font-size: 14px; line-height: 1.55; color: #475569;">
            A verified student funding application <strong>${idea.idea_title}</strong> (<code>${idea.id}</code>) by <strong>${idea.student_name}</strong> (${idea.college_name || 'Student Innovator'}) has passed Verdika's 5-Agent AI verification pipeline.
          </p>

          <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13.5px;">
            <tr style="border-bottom: 1px solid #f1f5f9;">
              <td style="padding: 8px 0; color: #64748b;">Requested Funding:</td>
              <td style="padding: 8px 0; font-weight: 700; text-align: right;">₹${Number(idea.requested_amount || 0).toLocaleString('en-IN')} (${idea.tenure_months || 24} mo)</td>
            </tr>
            <tr style="border-bottom: 1px solid #f1f5f9;">
              <td style="padding: 8px 0; color: #64748b;">Detected Video Language:</td>
              <td style="padding: 8px 0; font-weight: 700; text-align: right;">${detectedLang}${vid.translatedToEnglish ? ' → Translated to English' : ''}</td>
            </tr>
            <tr style="border-bottom: 1px solid #f1f5f9;">
              <td style="padding: 8px 0; color: #64748b;">Overall AI Score:</td>
              <td style="padding: 8px 0; font-weight: 700; text-align: right;">${idea.overall_ai_score}/100</td>
            </tr>
            <tr style="border-bottom: 1px solid #f1f5f9;">
              <td style="padding: 8px 0; color: #64748b;">Market / Uniqueness / ROI:</td>
              <td style="padding: 8px 0; font-weight: 700; text-align: right;">${live.liveScore ?? 0} / ${uniq.uniquenessScore ?? 0} / ${rev.revenueViabilityScore ?? 0}</td>
            </tr>
          </table>

          <div style="background: #f8fafc; border-left: 4px solid #6366f1; padding: 14px; border-radius: 6px; margin: 16px 0;">
            <div style="font-size: 12px; font-weight: 700; color: #4338ca; text-transform: uppercase; margin-bottom: 6px;">English Translation of Pitch Video & Evaluation</div>
            <p style="margin: 0; font-size: 13.5px; line-height: 1.5; color: #334155;">
              ${vid.englishTranslatedTranscript || vid.transcriptSummary || idea.ai_summary}
            </p>
          </div>

          <p style="font-size: 13px; color: #475569;">
            The complete translated English NBFC Report PDF is attached to this email. Use the secure portal below to watch the original pitch video and approve/decline the facility.
          </p>

          <div style="text-align: center; margin: 24px 0 8px;">
            <a href="${reviewUrl}" style="background: #4f46e5; color: #ffffff; text-decoration: none; padding: 11px 24px; border-radius: 6px; font-weight: 600; font-size: 14px; display: inline-block;">
              Review Confidential Pitch & Video →
            </a>
          </div>
        </div>
      </div>
    </body>
    </html>
  `;

  const text = [
    `VERDIKA NBFC ENGLISH DEAL MEMO — ${idea.idea_title} (${idea.id})`,
    `Student: ${idea.student_name} (${idea.college_name || 'Student'})`,
    `Requested: INR ${Number(idea.requested_amount || 0).toLocaleString('en-IN')}`,
    `Video Language Detected: ${detectedLang} (Translated to English)`,
    `Overall AI Score: ${idea.overall_ai_score}/100`,
    `English Video Summary: ${vid.englishTranslatedTranscript || vid.transcriptSummary || idea.ai_summary}`,
    `Review privately at: ${reviewUrl}`
  ].join('\n');

  let attachments = [];
  try {
    const pdfBuffer = await generateStudentIdeaFeedbackPdfBuffer(idea, companyName, { audience: 'nbfc' });
    if (pdfBuffer && pdfBuffer.length > 0) {
      attachments.push({
        filename: `Verdika-NBFC-English-Report-${idea.id}.pdf`,
        content: pdfBuffer
      });
    }
  } catch (pdfErr) {
    logger.warn(`[NbfcTranslatedReport] PDF generation warning for ${idea.id}:`, pdfErr.message);
  }

  try {
    const emailResult = await sendEmail({
      to: nbfcEmail,
      subject,
      html,
      text,
      fromName: 'Verdika NBFC Deal Desk',
      attachments
    });

    await Notification.create({
      application_id: idea.id,
      recipient_email: nbfcEmail,
      recipient_name: companyName,
      subject,
      decision: idea.ai_decision || 'sent_to_nbfc',
      content_html: html,
      status: 'sent'
    });

    logger.info(`[NbfcTranslatedReport] Sent English NBFC report to ${nbfcEmail} (${companyName}) for ${idea.id} [Detected: ${detectedLang}, Provider: ${emailResult.provider}]`);
    return {
      success: true,
      sentVia: emailResult.provider,
      recipientEmail: nbfcEmail,
      detectedLanguage: detectedLang,
      pdfAttached: attachments.length > 0
    };
  } catch (err) {
    logger.error(`[NbfcTranslatedReport Error] ${idea.id}:`, err.message);
    return { success: false, error: err.message, recipientEmail: nbfcEmail };
  }
}
