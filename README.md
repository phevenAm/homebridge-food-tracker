<p align="center"><img src="icon.png" width="128" height="128" alt="Food Tracker icon"></p>

# Food Tracker for Homebridge

Tell Siri what food you opened and when it needs eating. At lunch and dinner it reminds you:

- **Someone home:** it says it out loud on the kitchen HomePod.
- **Nobody home:** it sends a message to your phones instead.

There's also a list page on your home Wi-Fi at `http://admin.local:8587`.

<p align="center"><img src="docs/list-page.png" width="320" alt="The list page"></p>

## How it works

1. Say **"Hey Siri, opened food"**. Siri asks three questions:
   - "What did you open?" → *hummus*
   - "When does it need eating by?" → *Friday*
   - "When should I remind you?" → *the day before*
2. Siri replies: *"Added hummus. Eat it by Friday 4 December. I'll remind you from Thursday at lunchtime."*
3. From Thursday, at every lunch and dinner reminder, the HomePod says:
   *"Food reminder. Eat by tomorrow: hummus."*
4. Say **"Hey Siri, ate food"** → *hummus* to take it off the list. Or tap **Eaten** on the list page.

Reminders keep coming at each meal until you've eaten it. If the date passes, it says
*"Gone past its date: hummus"* once. Old food drops off the list 3 days after its date.

## Install

In the Homebridge **Terminal**:

```
cd /var/lib/homebridge
npm install github:phevenAm/homebridge-food-tracker
```

Then add the settings below and restart Homebridge.

## Settings

Add this to `platforms` in **JSON Config**:

```json
{
    "platform": "FoodTracker",
    "name": "Food Tracker",
    "lunchTime": "12:00",
    "dinnerTime": "17:00",
    "speakerName": "Kitchen",
    "ntfyTopic": "food-sam-PICK-SOMETHING-RANDOM"
}
```

| Setting | What it does | Default |
| --- | --- | --- |
| `lunchTime` | Lunch reminder, 24-hour time. Blank turns it off. | `12:00` |
| `dinnerTime` | Dinner reminder. Blank turns it off. | `17:00` |
| `speakerName` | The HomePod's AirPlay name (usually its room), or its IP address | `Kitchen` |
| `speakerVolume` | 0 to 100. Leave out to keep the HomePod's volume. | |
| `voice` | `en_GB-cori-medium`, `en_GB-jenny_dioco-medium`, `en_GB-alba-medium`, `en_GB-alan-medium`, `en_GB-northern_english_male-medium` | `en_GB-cori-medium` |
| `speakerEnabled` | `false` to never speak, only send to phones | `true` |
| `ntfyTopic` | Topic name for phone messages (see below) | |
| `alsoNotifyWhenHome` | Send to phones even when it's been said out loud | `false` |
| `defaultEatByDays` | If you say "don't know" for the date | `3` |
| `defaultRemind` | If you say "don't know" for the reminder | `the day before` |
| `keepPastDays` | Days to keep food on the list after its date | `3` |
| `homeSwitchName` | Name of the switch in Home | `Someone home` |
| `sensorName` | Name of the sensor in Home | `Food reminder` |
| `port` | List page port | `8587` |
| `apiKey` | Optional. If set, every link needs `?key=YOUR_KEY` | |

You can also change all of these in the plugin's **Settings** page in Homebridge.

## First start: the HomePod voice

The first time it starts, the plugin installs its speaking tools in the background:
**Piper** (a free voice that runs on the Pi) and **pyatv** (plays sound on the HomePod over AirPlay).
They go in their own folder at `/var/lib/homebridge/food-tracker`. Nothing else on the Pi changes.

This takes **5 to 15 minutes, once**. Homebridge keeps working. Watch the log for:

```
[Food Tracker] Speaker set-up 1 of 3: making a Python folder for the speaker tools…
[Food Tracker] Speaker set-up 2 of 3: installing pyatv, which plays sound on the HomePod…
[Food Tracker] Speaker set-up 3 of 3: downloading the en_GB-cori-medium voice…
[Food Tracker] Speaker set-up done. Ready to speak on "Kitchen".
```

Then open the list page and tap **Test speaker**.

**The HomePod must allow AirPlay from the Pi.** In the Home app: **Home Settings → Speakers & TV →
Allow Speaker & TV Access**, choose **Everyone** or **Anyone on the Same Network**.
"Only People Sharing This Home" blocks the Pi. Restart the HomePod after changing it.

Speaking cuts over any music playing on the HomePod for a few seconds.

## Who's home

The plugin adds a switch to Home called **Someone home**. Two Home app automations keep it right:

1. **Automation → + → People Arrive** → when anyone arrives → turn **Someone home** on.
2. **Automation → + → People Leave** → when the last person leaves → turn **Someone home** off.

Both of you need to be members of the Home, with location on, for this to work.
You can use this switch in other automations too.

## Messages to phones

When nobody's home (or the HomePod can't be reached), the reminder goes to phones. Two ways, and you can use both:

**ntfy (recommended).** A free push app that shows the real list, like *"Eat today: Hummus, Chicken"*.

1. Install **ntfy** from the App Store on each phone.
2. Tap **+** and enter your topic name, the same as `ntfyTopic`. Keep the server as `ntfy.sh`.
3. Make the topic long and random, like `food-sam-7k2p9x4q`. Anyone who knows the name can read it.

**Home app notification.** The plugin adds a sensor called **Food reminder** that goes off
when a reminder goes to phones. In the Home app, open it → settings → turn on **Notifications**.
The text is fixed, like *"Food reminder detected motion"*, but it works with no extra app.

## The Siri shortcuts

Make these in the **Shortcuts** app. Use your Pi's address: `admin.local`.
If `.local` doesn't work, use the Pi's IP address instead.

### 1. Opened food

1. Tap **+**, name it **Opened food**.
2. Add **Ask for Input**. Type: Text. Prompt: `What did you open?`
3. Add **Set Variable**. Name: `Food`.
4. Add **Ask for Input**. Prompt: `When does it need eating by?`
5. Add **Set Variable**. Name: `EatBy`.
6. Add **Ask for Input**. Prompt: `When should I remind you?`
7. Add **Set Variable**. Name: `Remind`.
8. Add **Get Contents of URL**. URL: `http://admin.local:8587/siri/add`
   - Tap the arrow to show more. **Method:** POST. **Request Body:** JSON.
   - Add three **Text** fields:
     - `food` → the **Food** variable
     - `eatBy` → the **EatBy** variable
     - `remind` → the **Remind** variable
9. Add **Show Result** (it picks up **Contents of URL**). Siri reads it out.

### 2. Ate food

1. Name it **Ate food**.
2. **Ask for Input**. Prompt: `What did you finish?`
3. **Get Contents of URL**: `http://admin.local:8587/siri/eaten`. Method POST, Request Body JSON,
   one Text field: `food` → **Provided Input**.
4. **Show Result**.

### 3. What needs eating

1. Name it **What needs eating**.
2. **Get Contents of URL**: `http://admin.local:8587/siri/list`
3. **Show Result**.

To give them to your wife: in Shortcuts, press and hold a shortcut → **Share** → **Copy iCloud Link**, and send it.
They also work said to the HomePod, if **Personal Requests** is on.

The shortcuts only reach the Pi when the phone is on home Wi-Fi.

## What you can say

**When does it need eating by?**
*today · tomorrow · Friday · 3 days · a week · the weekend · Monday next week · 4th December · 4/12 · don't know*

**When should I remind you?**

| Say | Reminders start |
| --- | --- |
| *the day before* · *don't know* | lunch, the day before |
| *2 days before* | lunch, 2 days before |
| *the night before* | dinner, the day before |
| *on the day* | lunch, on the day |
| *Thursday* | Thursday lunch |
| *Thursday dinner* · *Thursday evening* | Thursday dinner |
| *tonight* | today's dinner |
| *Thursday at 6pm* | an extra reminder at exactly 6pm Thursday, then every meal after |
| *never* · *no* | no reminders. It stays on the list. |

Siri always says the date back, so you can check it understood.
If it gets something wrong, tap **Eaten** on the list page and add it again.

## The list page

Open `http://admin.local:8587` on your phone. In Safari, tap **Share → Add to Home Screen** to keep it as an app.

It shows the food grouped by how soon it needs eating, lets you add food and tap **Eaten**,
and shows whether the HomePod is ready. **Remind now** sends a reminder straight away for anything due.

## Links for other apps

| Link | What it does |
| --- | --- |
| `POST /siri/add` | Add food. JSON `{ "food", "eatBy", "remind" }`. Replies with a sentence. |
| `POST /siri/eaten` | Take food off by name. JSON `{ "food" }`. Replies with a sentence. |
| `GET /siri/list` | The list as a sentence |
| `GET /api/food` | The list as JSON |
| `POST /api/food` | Add food, JSON reply |
| `DELETE /api/food/{id}` | Take food off |
| `GET /api/status` | Meal times, who's home, speaker status |
| `GET /api/speakers` | AirPlay speakers the Pi can see |
| `POST /api/remind-now` | Send a reminder now |
| `POST /api/test-speaker` | Say a test sentence on the HomePod |

## Troubleshooting

| What you see | What to do |
| --- | --- |
| `No speaker called "Kitchen". Speakers found: …` | Set `speakerName` to one of the names listed. |
| `not connected to remote` or connection errors | Check the HomePod's **Allow Speaker & TV Access** setting (see above). |
| `Couldn't make the Python folder` | Run `sudo apt-get install -y python3-venv` in the Terminal, then restart Homebridge. |
| `Couldn't install Piper … needs a 64-bit Pi` | Run `sudo apt-get install -y espeak-ng`, then restart. It uses a simpler voice. |
| `Couldn't download the voice` | Check the Pi's internet, then tap **Retry speaker** on the list page. |
| Siri says it couldn't connect | Your phone isn't on home Wi-Fi, or the address is wrong. Try the Pi's IP address. |
| `Couldn't start the web page on port 8587` | Something else uses that port. Set `port` to another number and update the shortcuts. |
| Reminders spoken when nobody's in | Check the two **Someone home** automations. |

## How it's built

```
index.js          The Homebridge plugin: Home accessories and the meal-time clock
lib/dates.js      Understands "Friday", "3 days", "the day before" and so on
lib/food.js       The list rules: adding food, when reminders happen, finding food by name
lib/messages.js   What Siri and the HomePod say, and the phone messages
lib/speaker.js    Installs Piper and pyatv, makes the speech, plays it on the HomePod
lib/speak.py      Small Python helper that plays a sound file over AirPlay
lib/notify.js     Sends ntfy messages
lib/server.js     The list page, Siri links and JSON API
public/           The list page
test/             Tests: npm test
```

The food list is saved in `/var/lib/homebridge/food-tracker.json`.
