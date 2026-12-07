# User manual

For a new user (for example your friend) setting up and using the app for the first time. Button names may change while the app is built.

**TL;DR:** accept the sheet invite, open the app link in Chrome, add it to your home screen, enter your name, the script link and passcode once, then scan boxes. Fill in the insurance details in the sheet afterwards.

## Before you start, you need

- An Android phone with Chrome
- A Google account, and the invite email for the LEGO inventory sheet (accept it, so you can open the sheet as an editor)
- Three things from the sheet owner, sent privately:
  - the app link (a GitHub Pages address)
  - the script link
  - the passcode
- Good light and a table to put boxes on

## Step 1: Open the app

- Open the app link in Chrome on your phone.
- When Chrome asks to use the camera, choose **Allow while visiting the site**. The scanner can't work without it.
- Tapped "Never allow" by mistake? Tap the icon left of the web address, open **Site settings** and set Camera to Allow ([Chrome help](https://support.google.com/chrome/answer/114662)).

## Step 2: Add it to your home screen

- In Chrome, tap the three-dot menu, then **Add to Home screen**. If Chrome offers **Install app**, pick that ([Chrome developer blog](https://developer.chrome.com/blog/how_chrome_helps_users_install_the_apps_they_value)).
- From now on, open the app from its icon on your home screen.

## Step 3: Connect the app to the sheet (once per phone)

- The first time you open the app, it shows the settings screen. Later you can reach it through the **Settings** link on the scan screen.
- Fill in your name, paste the script link and type the passcode, then save. Your name is saved with every box you scan.
- The phone remembers both. You only need to do this again if you clear Chrome's data or switch phones.
- Don't share the links or passcode with anyone else. Anyone with both can add rows to the sheet.

## Step 4: Scan a box

- The app opens on the scan screen (screen 1). Point the camera at the barcode on the box (usually on the side or bottom).
- Below the camera: **Type it instead**, then **Settings** on the left and **Open sheet ↗** on the right. Open sheet opens the inventory sheet in Google Sheets; it appears once the app is connected to the sheet (not in demo mode).
- Hold the phone still, about 10–20 cm away, until it beeps or shows the result.
- **New set:** the app saves it and shows the picture, set name, number and retail price (screen 3). The box is now in the sheet.
- Then either:
  - fill in the **Details** (all optional, see below) and tap **Save & scan next box**, or
  - tap **Scan next box** at the bottom to skip the details. Nothing extra is saved; you can fill them in later in the sheet.
- **Set already in the sheet:** the app shows **Already scanned**, how many copies are in the sheet and who added them, and asks **Store it again?** (screen 2).
  - **YES** adds a new row as copy 2, 3 and so on, then shows screen 3 so you can add details for this copy.
  - **NO** adds nothing. Use this if you scanned the same box twice by accident.

## The details on screen 3

Everything here is optional. Tap **Details** to fold the section away if you only want to scan; the app remembers that until you close it.

- **Condition:** **New** (sealed), **Opened** (with box) or **Bagged** (no box, kept in plastic bags). Tap the chosen one again to clear it.
  - **New:** box, instructions and parts are filled in for you (yes, yes, complete).
  - **Opened** and **Bagged:** a **Contents** part appears: switch **Box** and **Instructions** on or off, and choose **Parts**: Complete, Some missing or Not checked.
    - Opened starts with Box and Instructions **on**; Bagged starts with both **off**, since bagged sets usually have no instructions. Change them if a set differs.
- **Purchase:** price (for example `49,99`), date and shop.
- **Storage:** location and notes.
- **Recent labels:** under Shop and Location, buttons with shops and locations used for earlier boxes. Tap one to fill it in, so the spelling stays the same.
- **Save & scan next box** saves only what you filled in, then opens the scanner. Fields you leave empty stay empty in the sheet.
- Receipts, photos and current value are not in the app: add them later in the sheet.

## Cancelling and going back

- Tap the **header bar** ("LEGO Scanner") at the top to go back to scanning. An **✕** shows there whenever going back cancels something.
- What it cancels:
  - **Already scanned?** (screen 2): nothing is added, the same as NO.
  - **Saved** (screen 3): the app asks first, then removes the box from the sheet again, details and all.
  - **Barcode not found** (screen 4): the same; the barcode is removed again.
  - **Type it instead** and **Settings**: nothing was saved, so it just goes back.
- To keep the box but skip the details, use **Scan next box** instead.
- A box can only be cancelled by the person who saved it, within 15 minutes. After that, delete the row in the sheet.

## Step 5: When the barcode isn't found

- The app shows the manual entry screen (screen 4).
- Type the set number printed on the front of the box, usually 4–6 digits, then tap **Find set**. Screen 3 follows, where you can add details.
- No number either? Tap **Save for later**. The barcode is stored, and the rest of the row can be filled in later in the sheet.

## Sets without a box or barcode

- Opened, built or loose sets have nothing to scan.
- On the scan screen, tap **Type it instead** and type the set number. Find it in the instruction booklet, or search for the set on [Brickset](https://brickset.com).

## Step 6: Add the insurance details in the sheet

Open the sheet on a computer or phone afterwards and fill in, per row:

- `receipt_link` and `photo_link`: upload to the shared Drive folder first, then paste the link
- `current_value_eur`, `value_checked_on`, `value_source`
- any details you skipped on screen 3: `condition`, `has_box`, `has_instructions`, `missing_parts`, `purchase_price`, `purchase_date`, `shop`, `storage_location`, `notes`

The **Summary** tab shows how many boxes still miss each of these.

Leave the columns the app filled in (`item_id`, `barcode`, `copy_number`, `scanned_at`) alone; changing them can break the duplicate check.

## If something goes wrong

- **Red error after scanning:** the box was **not** saved. Check your internet connection and scan it again.
- **"Wrong passcode" or access errors:** tap **Settings** on the scan screen and re-enter the script link and passcode. Ask the sheet owner if it still fails; the passcode may have changed.
- **Camera shows black or won't start:** check the camera permission (step 1), close other apps using the camera, and reopen the app.
- **Barcode won't read:** improve the light, move the phone a little further away, flatten the box if it's curved, or use manual entry.
- **Not sure whether a box was saved:** check the latest rows in the sheet before scanning again. If you scan it twice, the app will ask, and NO adds nothing.

## Good habits

- Scan one shelf or storage box at a time, and fill in `storage_location` for that batch straight away.
- Put photos and receipts in the shared folder as you go, rather than all at the end.
