export const CHANNEL_TOOL_DECLARATIONS = [
  {
    name: 'generateImage',
    description:
      'Generate a new image for the YouTube creator based on a natural language prompt and an anchor image that the user has provided. The anchor image id will be given to you in the conversation when available.',
    parameters: {
      type: 'OBJECT',
      properties: {
        prompt: {
          type: 'STRING',
          description:
            'Short clear description of the image to generate, e.g. "MrBeast-style thumbnail with shocked face and big red arrow".',
        },
        anchor_image_id: {
          type: 'STRING',
          description:
            'Identifier of the anchor image previously mentioned in the conversation. If none was mentioned, omit this field.',
        },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'plot_metric_vs_time',
    description:
      'Plot a numeric metric from the loaded YouTube channel JSON (e.g. view_count, like_count, comment_count, duration_seconds) versus a time field such as published_at for each video.',
    parameters: {
      type: 'OBJECT',
      properties: {
        metric_field: {
          type: 'STRING',
          description:
            'Exact JSON key to use on the Y axis, e.g. "view_count", "like_count", "comment_count", or "duration_seconds".',
        },
        date_field: {
          type: 'STRING',
          description:
            'Exact JSON key that holds the publish date, typically "published_at".',
        },
      },
      required: ['metric_field', 'date_field'],
    },
  },
  {
    name: 'play_video',
    description:
      'Select a video from the loaded channel JSON and present it as a clickable card (title + thumbnail) that opens the YouTube watch page in a new tab. You can select by title fragment, by ordinal position, or by most/least viewed.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title_fragment: {
          type: 'STRING',
          description:
            'Substring to match in the video title, e.g. "asbestos" or "black hole". Use this when the user mentions part of the title.',
        },
        ordinal: {
          type: 'NUMBER',
          description:
            '1-based index into the current list of videos (1 = first video, 2 = second, etc.) when the user says things like "first video" or "third video".',
        },
        strategy: {
          type: 'STRING',
          description:
            'Policy for automatic selection, e.g. "most_viewed" or "least_viewed". Use this when the user says things like "most viewed video".',
        },
      },
      required: [],
    },
  },
  {
    name: 'compute_stats_json',
    description:
      'Compute summary statistics (mean, median, standard deviation, min, max, and count) for any numeric field in the loaded channel JSON, such as view_count, like_count, comment_count, or duration_seconds.',
    parameters: {
      type: 'OBJECT',
      properties: {
        field_name: {
          type: 'STRING',
          description:
            'Exact JSON key to analyze, e.g. "view_count", "like_count", "comment_count", or "duration_seconds".',
        },
      },
      required: ['field_name'],
    },
  },
];

const numericValues = (videos, field) =>
  videos
    .map((v) => Number(v[field]))
    .filter((n) => typeof n === 'number' && !Number.isNaN(n));

const median = (sorted) =>
  sorted.length % 2 === 0
    ? (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
    : sorted[Math.floor(sorted.length / 2)];

const fmt = (n) => +n.toFixed(4);

export const executeChannelTool = (toolName, args, videos) => {
  console.group(`[Channel Tool] ${toolName}`);
  console.log('args:', args);
  console.log('videos:', videos.length);
  console.groupEnd();

  switch (toolName) {
    case 'compute_stats_json': {
      const field = args.field_name;
      const vals = numericValues(videos, field);
      if (!vals.length) {
        return {
          error: `No numeric values found for field "${field}". Available numeric-like fields include view_count, like_count, comment_count, duration_seconds if present.`,
        };
      }
      const sorted = [...vals].sort((a, b) => a - b);
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
      return {
        field_name: field,
        count: vals.length,
        mean: fmt(mean),
        median: fmt(median(sorted)),
        std: fmt(Math.sqrt(variance)),
        min: Math.min(...vals),
        max: Math.max(...vals),
      };
    }

    case 'plot_metric_vs_time': {
      const metric = args.metric_field;
      const dateField = args.date_field;
      const points = videos
        .map((v) => ({
          date: v[dateField],
          value: Number(v[metric]),
          title: v.title,
        }))
        .filter((p) => p.date && !Number.isNaN(p.value));
      if (!points.length) {
        return {
          error: `Could not build a time series for metric "${metric}" vs "${dateField}".`,
        };
      }
      points.sort((a, b) => new Date(a.date) - new Date(b.date));
      return {
        _chartType: 'metric_vs_time',
        metricField: metric,
        dateField,
        points,
      };
    }

    case 'play_video': {
      if (!videos.length) {
        return { error: 'No videos loaded.' };
      }
      const titleFragment = (args.title_fragment || '').toLowerCase();
      const ordinal = Number(args.ordinal || 0);
      const strategy = (args.strategy || '').toLowerCase();

      let chosen = null;

      if (titleFragment) {
        chosen =
          videos.find((v) => (v.title || '').toLowerCase().includes(titleFragment)) || null;
      }

      if (!chosen && ordinal && ordinal >= 1 && ordinal <= videos.length) {
        chosen = videos[ordinal - 1];
      }

      if (!chosen && (strategy === 'most_viewed' || strategy === 'least_viewed')) {
        const sorted = [...videos].filter((v) => v.view_count != null);
        sorted.sort((a, b) =>
          strategy === 'most_viewed' ? b.view_count - a.view_count : a.view_count - b.view_count
        );
        chosen = sorted[0] || null;
      }

      if (!chosen) {
        chosen = videos[0];
      }

      return {
        _videoCard: true,
        title: chosen.title,
        video_url: chosen.video_url,
        thumbnail_url: chosen.thumbnail_url || null,
      };
    }

    case 'generateImage': {
      // The actual image generation is handled on the client side UI.
      // This tool call is logged for transparency but returns a stub result.
      return {
        note:
          'generateImage was requested. The UI will use the provided prompt and anchor image to generate and display an image.',
        prompt: args.prompt,
        anchor_image_id: args.anchor_image_id || null,
      };
    }

    default:
      return { error: `Unknown tool: ${toolName}` };
  }
};

