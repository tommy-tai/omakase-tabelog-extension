# Omakase Tabelog Rating Extension

A Chrome extension that automatically displays Tabelog ratings on Omakase.in restaurant pages.

## Features

- 🍣 Automatically detects when you're viewing a restaurant on omakase.in
- ⭐ Fetches and displays the corresponding Tabelog rating
- 🔗 Direct link to the Tabelog page for more details
- 🎨 Clean, unobtrusive UI that matches the page design

## Understanding Tabelog Ratings

Tabelog has a stricter rating system than most review sites:

| Rating | Meaning |
|--------|---------|
| 4.0+ | Exceptional - Top 0.05% of restaurants |
| 3.5 - 3.9 | Excellent - Top 3% |
| 3.0 - 3.4 | Good - Worth visiting |
| Below 3.0 | Average |

A 3.5 on Tabelog is roughly equivalent to a 4.5 on other platforms!

## Installation

### Developer Mode (Unpacked Extension)

1. Download or clone this repository
2. Open Chrome and navigate to `chrome://extensions/`
3. Enable **Developer mode** (toggle in the top right)
4. Click **Load unpacked**
5. Select the `omakase-tabelog-extension` folder

### From ZIP File

1. Extract the ZIP file to a folder
2. Follow steps 2-5 above

## Usage

1. Visit any restaurant page on omakase.in (e.g., `https://omakase.in/en/r/fa131638`)
2. The extension will automatically search for the restaurant on Tabelog
3. The Tabelog rating will appear below the restaurant name
4. Click on the rating widget to visit the Tabelog page directly

## How It Works

1. **Detection**: The extension runs on pages matching `omakase.in/*/r/*`
2. **Extraction**: It extracts the restaurant name (in English and Japanese if available)
3. **Search**: It searches Tabelog for the restaurant
4. **Display**: The rating is displayed in a clean widget

## Troubleshooting

### Rating not found
- Some restaurants may not be listed on Tabelog
- The Japanese name might differ slightly
- Try clicking "Search on Tabelog" to search manually

### Extension not working
- Make sure you're on a restaurant page (URL contains `/r/`)
- Check that the extension is enabled in `chrome://extensions/`
- Try refreshing the page

## Privacy

This extension:
- Only runs on omakase.in pages
- Only fetches data from tabelog.com
- Does not collect or store any personal data
- Does not track your browsing history

## Technical Notes

- Uses Chrome Manifest V3
- Content script injection for UI
- Fetch API for Tabelog requests
- No external dependencies

## License

MIT License - feel free to modify and share!

## Contributing

Issues and pull requests are welcome!
