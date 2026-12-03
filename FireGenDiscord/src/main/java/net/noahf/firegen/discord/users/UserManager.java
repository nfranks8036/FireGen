package net.noahf.firegen.discord.users;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import lombok.Getter;
import net.dv8tion.jda.api.JDA;
import net.dv8tion.jda.api.entities.User;
import net.noahf.firegen.api.Contributor;
import net.noahf.firegen.api.FireGenVariables;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.config.ConfigManager;
import net.noahf.firegen.discord.utilities.JsonUtilities;
import net.noahf.firegen.discord.utilities.Log;
import net.noahf.firegen.discord.utilities.Manager;
import org.jetbrains.annotations.Nullable;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

@Getter
public class UserManager extends Manager<UserManager> {

    private final List<DiscordUser> users;

    public UserManager(JDA jda, ConfigManager config) {
        super(UserManager.class, "Users");

        this.users = new ArrayList<>();
        this.importUsers(jda, config);
    }

    public void addUser(DiscordUser user) {
        this.users.add(user);
    }

    public void addUser(Contributor<User> contributor) {
        this.users.add(new DiscordUser(
                contributor.getId(), contributor.getUsername(), contributor.getUserObject(),
                false, (contributor instanceof FireGenUser<?> user ? user.getPassword() : null)
        ));
    }

    public @Nullable DiscordUser getById(long id) {
        for (DiscordUser user : this.users) {
            if (user.getId() == id) {
                user.importIfNot(Main.bot.jda());
                return user;
            }
        }
        return null;
    }

    public @Nullable DiscordUser getByDiscord(User user) {
        return this.getById(user.getIdLong());
    }

    public DiscordUser getByDiscordNotNull(User user) {
        DiscordUser u = this.getByDiscord(user);
        if (u != null) {
            return u;
        }
        u = new DiscordUser(user.getIdLong(), user.getName(), user, false, null);
        this.users.add(u);
        return u;
    }

    public FireGenUser<?> get(String name, @Nullable String password) {
        Log.info("From users: " + this.users.stream().map(FireGenUser::getUsername).toList());
        Log.info("Checking: [" + name + " @ " + password + "]");
        for (FireGenUser<?> user : this.users) {
            if (!user.getUsername().equals(name)) {
                continue;
            }
            Log.info("> Username: " + user.getUsername() + " @ " + user.getPassword() + " (token: " + user.getToken() + ")");
            if (user.getPassword() != null && (!user.getPassword().equalsIgnoreCase(password) && !user.getToken().equals(password))) {
                throw new UnauthorizedException();
            }
            return user;
        }
        throw new UnauthorizedException();
    }

    public Optional<FireGenUser<?>> get(String loginUsername) {
        for (FireGenUser<?> user : this.users) {
            if (!user.getUsername().equals(loginUsername)) {
                continue;
            }
            return Optional.of(user);
        }
        return Optional.empty();
    }

    public boolean hasPermission(User user, Permission permission, Permission... andPermissions) {
        DiscordUser fireGenUser = this.getByDiscord(user);
        if (fireGenUser == null) {
            return false;
        }

        return fireGenUser.hasPermission(permission, andPermissions);
    }





    private void importUsers(JDA jda, ConfigManager config) {
        FireGenVariables vars = config.getFireGenVariables();
        JsonUtilities.stream(Main.bot, null, vars.usersFile(), (e) -> {
            Thread thread = new Thread(() -> {
                Log.info("Importing and searching for users...");
                long start = System.currentTimeMillis();
                JsonArray array = e.getAsJsonArray();
                int index = 0;
                for (JsonElement element : array.asList()) {
                    JsonObject userObject = element.getAsJsonObject();

                    String name = userObject.get("login_username").getAsString();
                    String pass = userObject.get("login_password").getAsString();
                    long id = userObject.get("id").getAsLong();
                    Permission[] permissions = this.getPermissionArray(userObject.get("permissions").getAsJsonArray());
                    User discordUser = jda.retrieveUserById(id).complete();
                    Log.debug(UserManager.class, "#" + index + ":Import:" + discordUser + " as '" + name + "'");

                    DiscordUser user = new DiscordUser(id, discordUser.getName(), discordUser, true, pass);
                    user.togglePermissions(permissions);
                    user.togglePermissions(Permission.DEFAULT);

                    this.addUser(user);
                    index++;
                }

                Log.info("Imported " + this.users.size() + " users in " + (System.currentTimeMillis() - start) + "ms.");
            });
            thread.start();
        });
    }

    private Permission[] getPermissionArray(JsonArray array) {
        List<JsonElement> elements = array.asList();
        Permission[] permissions = new Permission[elements.size()];
        for (int i = 0; i < permissions.length; i++) {
            String name = elements.get(i).getAsString();
            if (name.equalsIgnoreCase("*")) {
                return Permission.values();
            }

            permissions[i] = this.getPermissionFromName(name);
        }
        return permissions;
    }

    private Permission getPermissionFromName(String name) {
        Permission returned = null;
        try {
            returned = Permission.valueOf(name);
        } catch (IllegalArgumentException illegalArgumentException) {
            Log.warn("No permission exists by the name '" + name + "', check your users file and try again.");
        }
        return returned;
    }
}
